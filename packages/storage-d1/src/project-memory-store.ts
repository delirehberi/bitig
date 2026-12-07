import {
  CreateProjectMemoryInputSchema,
  NotFoundError,
  ProjectMemoryContradictionSchema,
  ProjectMemoryEntrySchema,
  ResolveProjectMemoryContradictionInputSchema,
  UpdateProjectMemoryInputSchema,
  ValidationError,
  defaultIdGenerator,
  type CreateProjectMemoryInput,
  type IdGenerator,
  type ProjectMemoryContradiction,
  type ProjectMemoryEntry,
  type ProjectMemoryKind,
  type ProjectMemoryStatus,
  type ResolveProjectMemoryContradictionInput,
  type UpdateProjectMemoryInput,
} from "@bitig/core";

export const PROJECT_MEMORY_SEARCH_DEFAULT_LIMIT = 10;
export const PROJECT_MEMORY_SEARCH_MAX_LIMIT = 50;
export const PROJECT_MEMORY_SEARCH_MAX_TERMS = 20;
/** D1 caps bound parameters per statement at 100; callers never load more than this in one call. */
export const PROJECT_MEMORY_GET_MANY_MAX = 50;

const ENTRY_COLUMNS = `id, project_id, kind, title, body, tags, role_scope, status, source_task_id,
  source_role_id, source_commit, superseded_by, verified_at, updated_at, authoritative, contradiction`;

interface EntryRow {
  id: string;
  project_id: string;
  kind: string;
  title: string;
  body: string;
  tags: string;
  role_scope: string;
  status: string;
  source_task_id: string | null;
  source_role_id: string | null;
  source_commit: string | null;
  superseded_by: string | null;
  verified_at: number | null;
  updated_at: number;
  authoritative: number;
  contradiction: string | null;
}

interface ProjectMemoryStoreOptions {
  generateId?: IdGenerator;
  now?: () => number;
}

export interface ProjectMemoryListFilters {
  readonly kind?: ProjectMemoryKind | undefined;
  readonly status?: ProjectMemoryStatus | undefined;
  readonly tag?: string | undefined;
  readonly roleScope?: string | undefined;
  readonly hasContradiction?: boolean | undefined;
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

function toIso(milliseconds: number): string {
  return new Date(milliseconds).toISOString();
}

function parseContradiction(raw: string | null): ProjectMemoryContradiction | null {
  if (raw === null) return null;
  return ProjectMemoryContradictionSchema.parse(JSON.parse(raw) as unknown);
}

function toEntry(row: EntryRow, anchors: readonly string[]): ProjectMemoryEntry {
  return ProjectMemoryEntrySchema.parse({
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    tags: JSON.parse(row.tags) as unknown,
    roleScope: row.role_scope,
    status: row.status,
    sourceTaskId: row.source_task_id,
    sourceRoleId: row.source_role_id,
    sourceCommit: row.source_commit,
    supersededBy: row.superseded_by,
    verifiedAt: row.verified_at === null ? null : toIso(row.verified_at),
    updatedAt: toIso(row.updated_at),
    anchors: [...anchors],
    authoritative: row.authoritative === 1,
    contradiction: parseContradiction(row.contradiction),
  });
}

/**
 * Turns free text into an FTS5 query of quoted terms joined with AND. Quoting keeps user input
 * from being read as FTS5 operators (NEAR, OR, column filters, unbalanced quotes).
 */
function toFtsQuery(query: string): string {
  const terms = query
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .slice(0, PROJECT_MEMORY_SEARCH_MAX_TERMS);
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
    const authoritative = parsed.authoritative === true ? 1 : 0;
    await this.d1.batch([
      this.d1
        .prepare(
          `INSERT INTO project_memory (id, project_id, kind, title, body, tags, role_scope, status,
           source_task_id, source_role_id, source_commit, superseded_by, verified_at, updated_at,
           authoritative, contradiction)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL, NULL, ?, ?, NULL)`,
        )
        .bind(
          id,
          projectId,
          parsed.kind,
          parsed.title,
          parsed.body,
          JSON.stringify(parsed.tags),
          parsed.roleScope,
          parsed.sourceTaskId,
          parsed.sourceRoleId,
          parsed.sourceCommit,
          this.now(),
          authoritative,
        ),
      ...this.anchorStatements(projectId, id, parsed.anchors),
    ]);
    return this.getOrThrow(projectId, id);
  }

  /** Edits a live entry. Superseded entries are history and cannot be edited. */
  async update(projectId: string, id: string, input: UpdateProjectMemoryInput): Promise<ProjectMemoryEntry> {
    const patch = UpdateProjectMemoryInputSchema.parse(input);
    const current = await this.get(projectId, id);
    if (!current) throw new NotFoundError("project_memory", id);
    if (current.status === "superseded") {
      throw new ValidationError("project memory update", [
        {
          code: "custom",
          message: "superseded entries cannot be edited",
          path: ["status"],
        },
      ]);
    }

    const assignments: string[] = ["updated_at = ?"];
    const values: (string | number | null)[] = [this.now()];
    const assign = (column: string, value: string | number | null): void => {
      assignments.push(`${column} = ?`);
      values.push(value);
    };
    if (patch.kind !== undefined) assign("kind", patch.kind);
    if (patch.title !== undefined) assign("title", patch.title);
    if (patch.body !== undefined) assign("body", patch.body);
    if (patch.tags !== undefined) assign("tags", JSON.stringify(patch.tags));
    if (patch.roleScope !== undefined) assign("role_scope", patch.roleScope);
    if (patch.status !== undefined) assign("status", patch.status);
    if (patch.sourceCommit !== undefined) assign("source_commit", patch.sourceCommit);
    if (patch.verifiedAt !== undefined) {
      assign("verified_at", patch.verifiedAt === null ? null : Date.parse(patch.verifiedAt));
    }
    if (patch.authoritative !== undefined) {
      assign("authoritative", patch.authoritative ? 1 : 0);
    }
    if (patch.contradiction !== undefined) {
      assign("contradiction", patch.contradiction === null ? null : JSON.stringify(patch.contradiction));
    }

    const statements = [
      this.d1
        .prepare(
          `UPDATE project_memory SET ${assignments.join(", ")}
         WHERE id = ? AND project_id = ? AND status != 'superseded'`,
        )
        .bind(...values, id, projectId),
    ];
    if (patch.anchors !== undefined) {
      statements.push(
        this.d1
          .prepare(`DELETE FROM memory_anchors WHERE entry_id = ? AND ${this.liveEntryCondition()}`)
          .bind(id, id, projectId),
      );
      statements.push(...this.anchorStatements(projectId, id, patch.anchors));
    }
    const [updated] = await this.d1.batch(statements);
    if (!rowsMatched(updated)) {
      throw new ValidationError("project memory update", [
        {
          code: "custom",
          message: "entry was superseded while it was being edited",
          path: ["status"],
        },
      ]);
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
    const old = await this.get(projectId, supersededId);
    if (!old) throw new NotFoundError("project_memory", supersededId);
    if (old.status === "superseded") {
      throw new ValidationError("project memory supersede", [
        {
          code: "custom",
          message: "entry is already superseded",
          path: ["status"],
        },
      ]);
    }

    const newId = this.generateId();
    const now = this.now();
    const authoritative = parsed.authoritative === true ? 1 : 0;
    const verifiedAt = options.markVerified === true ? now : null;
    // The insert is conditional on the old entry still being live, so a lost race writes nothing.
    const insertReplacement = this.d1
      .prepare(
        `INSERT INTO project_memory (id, project_id, kind, title, body, tags, role_scope, status,
         source_task_id, source_role_id, source_commit, superseded_by, verified_at, updated_at,
         authoritative, contradiction)
       SELECT ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL, ?, ?, ?, NULL
       WHERE ${this.liveEntryCondition()}`,
      )
      .bind(
        newId,
        projectId,
        parsed.kind,
        parsed.title,
        parsed.body,
        JSON.stringify(parsed.tags),
        parsed.roleScope,
        parsed.sourceTaskId,
        parsed.sourceRoleId,
        parsed.sourceCommit,
        verifiedAt,
        now,
        authoritative,
        supersededId,
        projectId,
      );
    const clearContradictionSql = options.clearContradiction === true ? ", contradiction = NULL" : "";
    const markSuperseded = this.d1
      .prepare(
        `UPDATE project_memory SET status = 'superseded', superseded_by = ?, updated_at = ?${clearContradictionSql}
       WHERE id = ? AND project_id = ? AND status != 'superseded'`,
      )
      .bind(newId, now, supersededId, projectId);
    const results = await this.d1.batch([
      insertReplacement,
      ...this.anchorStatements(projectId, newId, parsed.anchors),
      markSuperseded,
    ]);
    if (!rowsMatched(results.at(-1))) {
      throw new ValidationError("project memory supersede", [
        {
          code: "custom",
          message: "entry was superseded concurrently",
          path: ["status"],
        },
      ]);
    }
    return {
      superseded: await this.getOrThrow(projectId, supersededId),
      replacement: await this.getOrThrow(projectId, newId),
    };
  }

  /** Lists project memory entries ordered by most recently updated, with optional filters. */
  async list(projectId: string, filters: ProjectMemoryListFilters = {}): Promise<ProjectMemoryEntry[]> {
    const clauses: string[] = ["project_id = ?"];
    const values: (string | number)[] = [projectId];
    if (filters.kind !== undefined) {
      clauses.push("kind = ?");
      values.push(filters.kind);
    }
    if (filters.status !== undefined) {
      clauses.push("status = ?");
      values.push(filters.status);
    }
    if (filters.roleScope !== undefined) {
      clauses.push("role_scope = ?");
      values.push(filters.roleScope);
    }
    if (filters.hasContradiction === true) {
      clauses.push("contradiction IS NOT NULL");
    } else if (filters.hasContradiction === false) {
      clauses.push("contradiction IS NULL");
    }

    const { results: rows } = await this.d1
      .prepare(
        `SELECT ${ENTRY_COLUMNS} FROM project_memory
       WHERE ${clauses.join(" AND ")}
       ORDER BY updated_at DESC, id ASC`,
      )
      .bind(...values)
      .all<EntryRow>();

    const anchorsById = await this.loadAnchorsByEntryId(
      projectId,
      rows.map((row) => row.id),
    );
    const entries = rows.map((row) => toEntry(row, anchorsById.get(row.id) ?? []));
    const tagFilter = filters.tag?.trim().toLowerCase();
    if (!tagFilter) return entries;
    return entries.filter((entry) => entry.tags.some((tag) => tag.toLowerCase() === tagFilter));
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

  /**
   * Resolves a flagged contradiction on a live entry. Human resolutions always mark the resulting
   * entry authoritative and verified so the curator will never overwrite the decision.
   */
  async resolveContradiction(
    projectId: string,
    id: string,
    input: ResolveProjectMemoryContradictionInput,
  ): Promise<ResolveContradictionResult> {
    const parsed = ResolveProjectMemoryContradictionInputSchema.parse(input);
    const current = await this.get(projectId, id);
    if (!current) throw new NotFoundError("project_memory", id);
    if (current.status === "superseded") {
      throw new ValidationError("project memory contradiction", [
        {
          code: "custom",
          message: "superseded entries cannot resolve contradictions",
          path: ["status"],
        },
      ]);
    }
    const flagged = current.contradiction;
    if (!flagged) {
      throw new ValidationError("project memory contradiction", [
        {
          code: "custom",
          message: "entry has no flagged contradiction",
          path: ["contradiction"],
        },
      ]);
    }

    const verifiedAt = toIso(this.now());
    if (parsed.action === "keep_existing") {
      const updated = await this.update(projectId, id, {
        ...(parsed.title !== undefined ? { title: parsed.title } : {}),
        ...(parsed.body !== undefined ? { body: parsed.body } : {}),
        ...(parsed.tags !== undefined ? { tags: parsed.tags } : {}),
        ...(parsed.anchors !== undefined ? { anchors: parsed.anchors } : {}),
        status: "active",
        verifiedAt,
        authoritative: true,
        contradiction: null,
      });
      return { entry: updated, superseded: null };
    }

    const nextTitle = parsed.title ?? flagged.proposedTitle;
    const nextBody = parsed.body ?? flagged.proposedBody;
    const nextTags = parsed.tags ?? flagged.proposedTags;
    const nextAnchors = parsed.anchors ?? flagged.proposedAnchors;

    if (parsed.action === "apply_proposed") {
      const updated = await this.update(projectId, id, {
        title: nextTitle,
        body: nextBody,
        tags: nextTags,
        anchors: nextAnchors,
        ...(flagged.sourceCommit !== null ? { sourceCommit: flagged.sourceCommit } : {}),
        status: "active",
        verifiedAt,
        authoritative: true,
        contradiction: null,
      });
      return { entry: updated, superseded: null };
    }

    const result = await this.supersede(
      projectId,
      id,
      {
        kind: current.kind,
        title: nextTitle,
        body: nextBody,
        tags: nextTags,
        roleScope: current.roleScope,
        sourceTaskId: flagged.sourceTaskId ?? current.sourceTaskId,
        sourceRoleId: flagged.sourceRoleId ?? current.sourceRoleId,
        sourceCommit: flagged.sourceCommit ?? current.sourceCommit,
        anchors: nextAnchors,
        authoritative: true,
      },
      { clearContradiction: true, markVerified: true },
    );
    return { entry: result.replacement, superseded: result.superseded };
  }

  /** Returns the entry only when it belongs to the project. */
  async get(projectId: string, id: string): Promise<ProjectMemoryEntry | null> {
    const [entry] = await this.getMany(projectId, [id]);
    return entry ?? null;
  }

  /** Loads entries in the order given, skipping IDs that are missing or belong to another project. */
  async getMany(projectId: string, ids: readonly string[]): Promise<ProjectMemoryEntry[]> {
    if (ids.length === 0) return [];
    if (ids.length > PROJECT_MEMORY_GET_MANY_MAX) {
      throw new RangeError(
        `getMany accepts at most ${String(PROJECT_MEMORY_GET_MANY_MAX)} ids, got ${String(ids.length)}`,
      );
    }
    const placeholders = ids.map(() => "?").join(", ");
    const { results: rows } = await this.d1
      .prepare(`SELECT ${ENTRY_COLUMNS} FROM project_memory WHERE project_id = ? AND id IN (${placeholders})`)
      .bind(projectId, ...ids)
      .all<EntryRow>();
    const anchorsById = await this.loadAnchorsByEntryId(projectId, ids);
    const rowsById = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = rowsById.get(id);
      return row ? [toEntry(row, anchorsById.get(id) ?? [])] : [];
    });
  }

  /**
   * Full-text search over title, body and tags. Superseded entries are excluded. Results are ranked
   * by bm25; the project filter is applied in SQL, not after ranking.
   */
  async searchKeyword(
    projectId: string,
    query: string,
    limit: number = PROJECT_MEMORY_SEARCH_DEFAULT_LIMIT,
  ): Promise<ProjectMemoryEntry[]> {
    const ftsQuery = toFtsQuery(query);
    if (ftsQuery.length === 0) return [];
    const boundedLimit = Math.min(Math.max(1, Math.trunc(limit)), PROJECT_MEMORY_SEARCH_MAX_LIMIT);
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

  private async loadAnchorsByEntryId(projectId: string, ids: readonly string[]): Promise<Map<string, string[]>> {
    const anchorsById = new Map<string, string[]>();
    for (let offset = 0; offset < ids.length; offset += PROJECT_MEMORY_GET_MANY_MAX) {
      const chunk = ids.slice(offset, offset + PROJECT_MEMORY_GET_MANY_MAX);
      const placeholders = chunk.map(() => "?").join(", ");
      const { results: anchorRows } = await this.d1
        .prepare(
          `SELECT memory_anchors.entry_id, memory_anchors.path FROM memory_anchors
         JOIN project_memory ON project_memory.id = memory_anchors.entry_id
         WHERE project_memory.project_id = ? AND memory_anchors.entry_id IN (${placeholders})
         ORDER BY memory_anchors.path`,
        )
        .bind(projectId, ...chunk)
        .all<{ entry_id: string; path: string }>();
      for (const anchorRow of anchorRows) {
        const paths = anchorsById.get(anchorRow.entry_id) ?? [];
        paths.push(anchorRow.path);
        anchorsById.set(anchorRow.entry_id, paths);
      }
    }
    return anchorsById;
  }

  private async getOrThrow(projectId: string, id: string): Promise<ProjectMemoryEntry> {
    const entry = await this.get(projectId, id);
    if (!entry) throw new NotFoundError("project_memory", id);
    return entry;
  }

  /**
   * SQL predicate for "this entry is live in this project"; takes two bound values in order: entry ID,
   * project ID. Anchor writes use it so they cannot land on an entry that was superseded in the batch.
   */
  private liveEntryCondition(): string {
    return "EXISTS (SELECT 1 FROM project_memory WHERE id = ? AND project_id = ? AND status != 'superseded')";
  }

  private anchorStatements(projectId: string, entryId: string, paths: readonly string[]): D1PreparedStatement[] {
    return paths.map((path) =>
      this.d1
        .prepare(`INSERT INTO memory_anchors (entry_id, path) SELECT ?, ? WHERE ${this.liveEntryCondition()}`)
        .bind(entryId, path, entryId, projectId),
    );
  }
}
