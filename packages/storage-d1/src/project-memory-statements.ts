import type { CreateProjectMemoryInputSchema } from "@bitig/core";

/** A SQL predicate and its bound values, used to make a write conditional inside a D1 batch. */
export interface SqlCondition {
  readonly sql: string;
  readonly values: readonly (string | number | null)[];
}

/**
 * "This entry is live in this project". Anchor writes use it so they cannot land on an entry that
 * was superseded, or never inserted, in the same batch.
 */
export function liveEntry(projectId: string, entryId: string): SqlCondition {
  return {
    sql: "EXISTS (SELECT 1 FROM project_memory WHERE id = ? AND project_id = ? AND status != 'superseded')",
    values: [entryId, projectId],
  };
}

export function anchorStatements(
  d1: D1Database,
  entryId: string,
  paths: readonly string[],
  condition: SqlCondition,
): D1PreparedStatement[] {
  return paths.map((path) =>
    d1
      .prepare(`INSERT INTO memory_anchors (entry_id, path) SELECT ?, ? WHERE ${condition.sql}`)
      .bind(entryId, path, ...condition.values),
  );
}

export interface NewEntry {
  readonly id: string;
  readonly projectId: string;
  readonly input: ReturnType<typeof CreateProjectMemoryInputSchema.parse>;
  readonly updatedAt: number;
  readonly verifiedAt?: number | null;
}

/** Inserts an entry and its anchors, only when `condition` holds if one is given. */
export function insertEntryStatements(
  d1: D1Database,
  entry: NewEntry,
  condition: SqlCondition = { sql: "1", values: [] },
): D1PreparedStatement[] {
  const { id, projectId, input } = entry;
  const insert = d1
    .prepare(
      `INSERT INTO project_memory (id, project_id, kind, title, body, tags, role_scope, status,
       source_task_id, source_role_id, source_commit, superseded_by, verified_at, updated_at,
       authoritative, contradiction)
     SELECT ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL, ?, ?, ?, NULL WHERE ${condition.sql}`,
    )
    .bind(
      id,
      projectId,
      input.kind,
      input.title,
      input.body,
      JSON.stringify(input.tags),
      input.roleScope,
      input.sourceTaskId,
      input.sourceRoleId,
      input.sourceCommit,
      entry.verifiedAt ?? null,
      entry.updatedAt,
      input.authoritative === true ? 1 : 0,
      ...condition.values,
    );
  return [insert, ...anchorStatements(d1, id, input.anchors, liveEntry(projectId, id))];
}
