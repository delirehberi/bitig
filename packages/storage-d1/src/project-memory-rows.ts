import {
  ProjectMemoryContradictionSchema,
  ProjectMemoryEntrySchema,
  type ProjectMemoryContradiction,
  type ProjectMemoryEntry,
  type ProjectMemoryKind,
  type ProjectMemoryStatus,
} from "@bitig/core";

/** D1 caps bound parameters per statement at 100; callers never load more than this in one call. */
const GET_MANY_MAX = 50;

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

export interface ProjectMemoryListFilters {
  readonly kind?: ProjectMemoryKind | undefined;
  readonly status?: ProjectMemoryStatus | undefined;
  readonly tag?: string | undefined;
  readonly roleScope?: string | undefined;
  readonly hasContradiction?: boolean | undefined;
}

export function toIso(milliseconds: number): string {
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

async function loadAnchorsByEntryId(
  d1: D1Database,
  projectId: string,
  ids: readonly string[],
): Promise<Map<string, string[]>> {
  const anchorsById = new Map<string, string[]>();
  for (let offset = 0; offset < ids.length; offset += GET_MANY_MAX) {
    const chunk = ids.slice(offset, offset + GET_MANY_MAX);
    const placeholders = chunk.map(() => "?").join(", ");
    const { results: anchorRows } = await d1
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

/** Loads entries in the order given, skipping IDs that are missing or belong to another project. */
export async function loadEntries(
  d1: D1Database,
  projectId: string,
  ids: readonly string[],
): Promise<ProjectMemoryEntry[]> {
  if (ids.length === 0) return [];
  if (ids.length > GET_MANY_MAX) {
    throw new RangeError(`getMany accepts at most ${String(GET_MANY_MAX)} ids, got ${String(ids.length)}`);
  }
  const placeholders = ids.map(() => "?").join(", ");
  const { results: rows } = await d1
    .prepare(`SELECT ${ENTRY_COLUMNS} FROM project_memory WHERE project_id = ? AND id IN (${placeholders})`)
    .bind(projectId, ...ids)
    .all<EntryRow>();
  const anchorsById = await loadAnchorsByEntryId(d1, projectId, ids);
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = rowsById.get(id);
    return row ? [toEntry(row, anchorsById.get(id) ?? [])] : [];
  });
}

function listConditions(projectId: string, filters: ProjectMemoryListFilters) {
  const clauses: string[] = ["project_id = ?"];
  const values: string[] = [projectId];
  const columns = [
    ["kind", filters.kind],
    ["status", filters.status],
    ["role_scope", filters.roleScope],
  ] as const;
  for (const [column, value] of columns) {
    if (value === undefined) continue;
    clauses.push(`${column} = ?`);
    values.push(value);
  }
  if (filters.hasContradiction !== undefined) {
    clauses.push(filters.hasContradiction ? "contradiction IS NOT NULL" : "contradiction IS NULL");
  }
  return { sql: clauses.join(" AND "), values };
}

/** Lists a project's entries ordered by most recently updated, with optional filters. */
export async function listEntries(
  d1: D1Database,
  projectId: string,
  filters: ProjectMemoryListFilters,
): Promise<ProjectMemoryEntry[]> {
  const conditions = listConditions(projectId, filters);
  const { results: rows } = await d1
    .prepare(
      `SELECT ${ENTRY_COLUMNS} FROM project_memory
       WHERE ${conditions.sql}
       ORDER BY updated_at DESC, id ASC`,
    )
    .bind(...conditions.values)
    .all<EntryRow>();

  const anchorsById = await loadAnchorsByEntryId(
    d1,
    projectId,
    rows.map((row) => row.id),
  );
  const entries = rows.map((row) => toEntry(row, anchorsById.get(row.id) ?? []));
  const tagFilter = filters.tag?.trim().toLowerCase();
  if (!tagFilter) return entries;
  return entries.filter((entry) => entry.tags.some((tag) => tag.toLowerCase() === tagFilter));
}
