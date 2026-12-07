import {
  CreateProjectMemoryInputSchema,
  ProjectMemoryContradictionSchema,
  defaultIdGenerator,
  type CreateProjectMemoryInput,
  type IdGenerator,
  type ProjectMemoryContradiction,
  type ProjectMemoryEntry,
} from "@bitig/core";
import { anchorStatements, insertEntryStatements, liveEntry, type SqlCondition } from "./project-memory-statements";

export type CurationOutcome = "created" | "merged" | "superseded" | "flagged" | "skipped";

/** Identifies one candidate of one handoff, the unit of idempotency. */
export interface CurationItemKey {
  readonly handoffId: string;
  readonly itemIndex: number;
  readonly projectId: string;
}

export interface CurationRecord {
  readonly outcome: CurationOutcome;
  readonly entryId: string;
  readonly supersededId: string | null;
}

export interface CurationMergePatch {
  readonly title: string;
  readonly body: string;
  readonly tags: string[];
  readonly anchors: string[];
}

/** The entry changed after the curator read it; retrying makes it decide again on the new state. */
export class CurationConflictError extends Error {
  constructor(entryId: string) {
    super(`project memory entry ${entryId} changed while it was being curated`);
    this.name = "CurationConflictError";
  }
}

/**
 * "The entry is still exactly what the curator read, with no pending contradiction". Content writes
 * also require a non-authoritative entry, so a human edit can never be overwritten.
 */
function unchanged(entry: ProjectMemoryEntry, options: { readonly allowAuthoritative: boolean }): SqlCondition {
  const authoritative = options.allowAuthoritative ? "" : " AND authoritative = 0";
  return {
    sql: `EXISTS (SELECT 1 FROM project_memory WHERE id = ? AND project_id = ? AND updated_at = ?
      AND status != 'superseded' AND contradiction IS NULL${authoritative})`,
    values: [entry.id, entry.projectId, Date.parse(entry.updatedAt)],
  };
}

export class D1MemoryCurationStore {
  private readonly generateId: IdGenerator;
  private readonly now: () => number;

  constructor(
    private readonly d1: D1Database,
    options: { generateId?: IdGenerator; now?: () => number } = {},
  ) {
    this.generateId = options.generateId ?? defaultIdGenerator;
    this.now = options.now ?? Date.now;
  }

  async find(key: CurationItemKey): Promise<CurationRecord | null> {
    const row = await this.d1
      .prepare(
        `SELECT outcome, entry_id AS entryId, superseded_id AS supersededId FROM memory_curation_items
       WHERE handoff_id = ? AND item_index = ? AND project_id = ?`,
      )
      .bind(key.handoffId, key.itemIndex, key.projectId)
      .first<CurationRecord>();
    return row ?? null;
  }

  async skip(key: CurationItemKey, entryId: string): Promise<CurationRecord> {
    const record: CurationRecord = { outcome: "skipped", entryId, supersededId: null };
    await this.recordStatement(key, record).run();
    return record;
  }

  async create(key: CurationItemKey, input: CreateProjectMemoryInput): Promise<CurationRecord> {
    const record: CurationRecord = { outcome: "created", entryId: this.generateId(), supersededId: null };
    await this.d1.batch([
      this.recordStatement(key, record),
      ...insertEntryStatements(this.d1, {
        id: record.entryId,
        projectId: key.projectId,
        input: CreateProjectMemoryInputSchema.parse(input),
        updatedAt: this.now(),
      }),
    ]);
    return record;
  }

  /** Rewrites a curator-owned entry in place. */
  async merge(key: CurationItemKey, entry: ProjectMemoryEntry, patch: CurationMergePatch): Promise<CurationRecord> {
    const record: CurationRecord = { outcome: "merged", entryId: entry.id, supersededId: null };
    const condition = unchanged(entry, { allowAuthoritative: false });
    const now = this.now();
    // The entry update comes last: it changes updated_at, which the other statements' condition reads.
    return this.guarded(entry, record, [
      this.recordStatement(key, record, condition),
      this.d1
        .prepare(`DELETE FROM memory_anchors WHERE entry_id = ? AND ${condition.sql}`)
        .bind(entry.id, ...condition.values),
      ...anchorStatements(this.d1, entry.id, patch.anchors, condition),
      // A correction to a needs_verify entry is the verification: it clears the flag (#BIT-240). The
      // CASE reads the status before this statement changes it.
      this.d1
        .prepare(
          `UPDATE project_memory SET title = ?, body = ?, tags = ?, status = 'active',
        verified_at = CASE WHEN status = 'needs_verify' THEN ? ELSE verified_at END, updated_at = ?
        WHERE id = ? AND ${condition.sql}`,
        )
        .bind(patch.title, patch.body, JSON.stringify(patch.tags), now, now, entry.id, ...condition.values),
    ]);
  }

  /** Retires a curator-owned entry in favour of a new one. */
  async supersede(
    key: CurationItemKey,
    entry: ProjectMemoryEntry,
    replacement: CreateProjectMemoryInput,
  ): Promise<CurationRecord> {
    const record: CurationRecord = { outcome: "superseded", entryId: this.generateId(), supersededId: entry.id };
    const condition = unchanged(entry, { allowAuthoritative: false });
    const now = this.now();
    const input = CreateProjectMemoryInputSchema.parse(replacement);
    return this.guarded(entry, record, [
      this.recordStatement(key, record, condition),
      ...insertEntryStatements(
        this.d1,
        { id: record.entryId, projectId: key.projectId, input, updatedAt: now },
        condition,
      ),
      this.d1
        .prepare(
          `UPDATE project_memory SET status = 'superseded', superseded_by = ?, updated_at = ?
        WHERE id = ? AND ${liveEntry(key.projectId, record.entryId).sql}`,
        )
        .bind(record.entryId, now, entry.id, ...liveEntry(key.projectId, record.entryId).values),
    ]);
  }

  /** Stores a proposal for a person to resolve; the entry's content stays as it is. */
  async flag(
    key: CurationItemKey,
    entry: ProjectMemoryEntry,
    contradiction: ProjectMemoryContradiction,
  ): Promise<CurationRecord> {
    const record: CurationRecord = { outcome: "flagged", entryId: entry.id, supersededId: null };
    const condition = unchanged(entry, { allowAuthoritative: true });
    const proposal = JSON.stringify(ProjectMemoryContradictionSchema.parse(contradiction));
    return this.guarded(entry, record, [
      this.recordStatement(key, record, condition),
      this.d1
        .prepare(`UPDATE project_memory SET contradiction = ?, updated_at = ? WHERE id = ? AND ${condition.sql}`)
        .bind(proposal, this.now(), entry.id, ...condition.values),
    ]);
  }

  async briefDirtyAt(projectId: string): Promise<string | null> {
    const row = await this.d1
      .prepare("SELECT dirty_at AS dirtyAt FROM project_brief_state WHERE project_id = ?")
      .bind(projectId)
      .first<{ dirtyAt: number }>();
    return row ? new Date(row.dirtyAt).toISOString() : null;
  }

  /** Runs a conditional batch whose first statement records the item only when the condition holds. */
  private async guarded(
    entry: ProjectMemoryEntry,
    record: CurationRecord,
    statements: D1PreparedStatement[],
  ): Promise<CurationRecord> {
    const [recorded] = await this.d1.batch(statements);
    if ((recorded?.meta.changes ?? 0) === 0) throw new CurationConflictError(entry.id);
    return record;
  }

  private recordStatement(
    key: CurationItemKey,
    record: CurationRecord,
    condition: SqlCondition = { sql: "1", values: [] },
  ): D1PreparedStatement {
    return this.d1
      .prepare(
        `INSERT INTO memory_curation_items
         (handoff_id, item_index, project_id, outcome, entry_id, superseded_id, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${condition.sql}`,
      )
      .bind(
        key.handoffId,
        key.itemIndex,
        key.projectId,
        record.outcome,
        record.entryId,
        record.supersededId,
        this.now(),
        ...condition.values,
      );
  }
}
