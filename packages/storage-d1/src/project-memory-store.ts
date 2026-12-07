import {
  CreateProjectMemoryInputSchema,
  NotFoundError,
  ProjectMemoryContradictionSchema,
  ResolveProjectMemoryContradictionInputSchema,
  UpdateProjectMemoryInputSchema,
  defaultIdGenerator,
  type CreateProjectMemoryInput,
  type IdGenerator,
  type ProjectMemoryContradiction,
  type ProjectMemoryEntry,
  type ResolveProjectMemoryContradictionInput,
  type UpdateProjectMemoryInput,
} from "@bitig/core";
import { invalidMemory, patchColumns, planContradictionResolution } from "./project-memory-changes";
import { listEntries, loadEntries, toIso, type ProjectMemoryListFilters } from "./project-memory-rows";
import { anchorStatements, insertEntryStatements, liveEntry } from "./project-memory-statements";

export type { ProjectMemoryListFilters } from "./project-memory-rows";

const SEARCH_DEFAULT_LIMIT = 10;
const SEARCH_MAX_LIMIT = 50;
const SEARCH_MAX_TERMS = 20;

interface ProjectMemoryStoreOptions {
  generateId?: IdGenerator;
  now?: () => number;
}

export interface ResolveContradictionResult {
  readonly entry: ProjectMemoryEntry;
  readonly superseded: ProjectMemoryEntry | null;
}

/**
 * D1 `meta.changes` can include rows touched by FTS sync triggers, so only "zero" is reliable:
 * a guarded UPDATE that matched nothing reports zero, and a matched one reports at least one.
 */
function rowsMatched(result: D1Result | undefined): boolean {
  return (result?.meta.changes ?? 0) > 0;
}

/**
 * Turns free text into an FTS5 query of quoted terms joined with AND. Quoting keeps user input
 * from being read as FTS5 operators (NEAR, OR, column filters, unbalanced quotes).
 */
function toFtsQuery(query: string): string {
  const terms = query
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .slice(0, SEARCH_MAX_TERMS);
  return terms.map((term) => `"${term.replaceAll('"', '""')}"`).join(" ");
}

export class D1ProjectMemoryStore {
  private readonly generateId: IdGenerator;
  private readonly now: () => number;

  constructor(
    private readonly d1: D1Database,
    options: ProjectMemoryStoreOptions = {},
  ) {
    this.generateId = options.generateId ?? defaultIdGenerator;
    this.now = options.now ?? Date.now;
  }

  /** Writes the entry and its anchors in one D1 batch, which runs as a transaction. */
  async create(projectId: string, input: CreateProjectMemoryInput): Promise<ProjectMemoryEntry> {
    const parsed = CreateProjectMemoryInputSchema.parse(input);
    const id = this.generateId();
    await this.d1.batch(insertEntryStatements(this.d1, { id, projectId, input: parsed, updatedAt: this.now() }));
    return this.getOrThrow(projectId, id);
  }

  /** Edits a live entry. Superseded entries are history and cannot be edited. */
  async update(projectId: string, id: string, input: UpdateProjectMemoryInput): Promise<ProjectMemoryEntry> {
    const patch = UpdateProjectMemoryInputSchema.parse(input);
    await this.requireLive(projectId, id, ["project memory update", "superseded entries cannot be edited"]);
    const [updated] = await this.d1.batch(this.updateStatements(projectId, id, patch));
    if (!rowsMatched(updated)) {
      throw invalidMemory("project memory update", "entry was superseded while it was being edited", "status");
    }
    return this.getOrThrow(projectId, id);
  }

  /**
   * Creates the replacement and marks the old entry superseded in one batch. The old entry must be
   * live: the conditional insert and the guarded update both check it inside the same transaction.
   */
  async supersede(
    projectId: string,
    supersededId: string,
    replacement: CreateProjectMemoryInput,
    options: { readonly clearContradiction?: boolean; readonly markVerified?: boolean } = {},
  ): Promise<{ superseded: ProjectMemoryEntry; replacement: ProjectMemoryEntry }> {
    const parsed = CreateProjectMemoryInputSchema.parse(replacement);
    await this.requireLive(projectId, supersededId, ["project memory supersede", "entry is already superseded"]);

    const newId = this.generateId();
    const now = this.now();
    const verifiedAt = options.markVerified === true ? now : null;
    // The insert is conditional on the old entry still being live, so a lost race writes nothing.
    const insertReplacement = insertEntryStatements(
      this.d1,
      { id: newId, projectId, input: parsed, updatedAt: now, verifiedAt },
      liveEntry(projectId, supersededId),
    );
    const clearContradictionSql = options.clearContradiction === true ? ", contradiction = NULL" : "";
    const markSuperseded = this.d1
      .prepare(
        `UPDATE project_memory SET status = 'superseded', superseded_by = ?, updated_at = ?${clearContradictionSql}
       WHERE id = ? AND project_id = ? AND status != 'superseded'`,
      )
      .bind(newId, now, supersededId, projectId);
    const results = await this.d1.batch([...insertReplacement, markSuperseded]);
    if (!rowsMatched(results.at(-1))) {
      throw invalidMemory("project memory supersede", "entry was superseded concurrently", "status");
    }
    return {
      superseded: await this.getOrThrow(projectId, supersededId),
      replacement: await this.getOrThrow(projectId, newId),
    };
  }

  /** Lists project memory entries ordered by most recently updated, with optional filters. */
  async list(projectId: string, filters: ProjectMemoryListFilters = {}): Promise<ProjectMemoryEntry[]> {
    return listEntries(this.d1, projectId, filters);
  }

  /** Deletes an entry (cascading its anchors and syncing FTS5 via trigger). */
  async delete(projectId: string, id: string): Promise<void> {
    const existing = await this.get(projectId, id);
    if (!existing) throw new NotFoundError("project_memory", id);
    await this.d1.prepare("DELETE FROM project_memory WHERE id = ? AND project_id = ?").bind(id, projectId).run();
  }

  /** Marks a live entry as verified (status = active, verified_at = now). */
  async markVerified(projectId: string, id: string): Promise<ProjectMemoryEntry> {
    return this.update(projectId, id, {
      status: "active",
      verifiedAt: toIso(this.now()),
    });
  }

  /** Flags a contradiction on a live entry without overwriting its existing content. */
  async flagContradiction(
    projectId: string,
    id: string,
    contradiction: ProjectMemoryContradiction,
  ): Promise<ProjectMemoryEntry> {
    const parsed = ProjectMemoryContradictionSchema.parse(contradiction);
    return this.update(projectId, id, { contradiction: parsed });
  }

  /** Resolves a flagged contradiction on a live entry with a person's decision. */
  async resolveContradiction(
    projectId: string,
    id: string,
    input: ResolveProjectMemoryContradictionInput,
  ): Promise<ResolveContradictionResult> {
    const parsed = ResolveProjectMemoryContradictionInputSchema.parse(input);
    const context = "project memory contradiction";
    const current = await this.requireLive(projectId, id, [
      context,
      "superseded entries cannot resolve contradictions",
    ]);
    const flagged = current.contradiction;
    if (!flagged) throw invalidMemory(context, "entry has no flagged contradiction", "contradiction");

    const resolution = planContradictionResolution(parsed, { current, flagged }, toIso(this.now()));
    if (resolution.type === "update") {
      return { entry: await this.update(projectId, id, resolution.patch), superseded: null };
    }
    const result = await this.supersede(projectId, id, resolution.replacement, {
      clearContradiction: true,
      markVerified: true,
    });
    return { entry: result.replacement, superseded: result.superseded };
  }

  /** Returns the entry only when it belongs to the project. */
  async get(projectId: string, id: string): Promise<ProjectMemoryEntry | null> {
    const [entry] = await this.getMany(projectId, [id]);
    return entry ?? null;
  }

  /** Loads entries in the order given, skipping IDs that are missing or belong to another project. */
  async getMany(projectId: string, ids: readonly string[]): Promise<ProjectMemoryEntry[]> {
    return loadEntries(this.d1, projectId, ids);
  }

  /**
   * Full-text search over title, body and tags. Superseded entries are excluded. Results are ranked
   * by bm25; the project filter is applied in SQL, not after ranking.
   */
  async searchKeyword(
    projectId: string,
    query: string,
    limit: number = SEARCH_DEFAULT_LIMIT,
  ): Promise<ProjectMemoryEntry[]> {
    const ftsQuery = toFtsQuery(query);
    if (ftsQuery.length === 0) return [];
    const boundedLimit = Math.min(Math.max(1, Math.trunc(limit)), SEARCH_MAX_LIMIT);
    const { results } = await this.d1
      .prepare(
        `SELECT project_memory_fts.entry_id AS id FROM project_memory_fts
       JOIN project_memory ON project_memory.id = project_memory_fts.entry_id
       WHERE project_memory_fts MATCH ? AND project_memory.project_id = ? AND project_memory.status != 'superseded'
       ORDER BY bm25(project_memory_fts) LIMIT ?`,
      )
      .bind(ftsQuery, projectId, boundedLimit)
      .all<{ id: string }>();
    return this.getMany(
      projectId,
      results.map((result) => result.id),
    );
  }

  private async requireLive(
    projectId: string,
    id: string,
    [context, message]: readonly [context: string, message: string],
  ): Promise<ProjectMemoryEntry> {
    const current = await this.get(projectId, id);
    if (!current) throw new NotFoundError("project_memory", id);
    if (current.status === "superseded") throw invalidMemory(context, message, "status");
    return current;
  }

  /** The guarded column update, plus the anchor replacement when the edit names anchors. */
  private updateStatements(projectId: string, id: string, patch: UpdateProjectMemoryInput): D1PreparedStatement[] {
    const columns = [["updated_at", this.now()] as const, ...patchColumns(patch)];
    const assignments = columns.map(([column]) => `${column} = ?`).join(", ");
    const statements = [
      this.d1
        .prepare(
          `UPDATE project_memory SET ${assignments}
         WHERE id = ? AND project_id = ? AND status != 'superseded'`,
        )
        .bind(...columns.map(([, value]) => value), id, projectId),
    ];
    if (patch.anchors === undefined) return statements;
    const live = liveEntry(projectId, id);
    return [
      ...statements,
      this.d1.prepare(`DELETE FROM memory_anchors WHERE entry_id = ? AND ${live.sql}`).bind(id, ...live.values),
      ...anchorStatements(this.d1, id, patch.anchors, live),
    ];
  }

  private async getOrThrow(projectId: string, id: string): Promise<ProjectMemoryEntry> {
    const entry = await this.get(projectId, id);
    if (!entry) throw new NotFoundError("project_memory", id);
    return entry;
  }
}
