import {
  PROJECT_MEMORY_ALL_ROLES,
  buildProjectMemoryEmbeddingText,
  buildProjectMemoryVectorMetadata,
  type ProjectMemoryEntry,
} from "@bitig/core";

export const PROJECT_MEMORY_EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const PROJECT_MEMORY_EMBEDDING_DIMENSIONS = 1024;

export interface ProjectMemoryVectorBindings {
  ai: Pick<Ai, "run">;
  index: Pick<VectorizeIndex, "upsert" | "deleteByIds" | "query">;
}

export interface ProjectMemorySearchFilters {
  kind?: ProjectMemoryEntry["kind"] | undefined;
  roleScope?: string | readonly string[] | undefined;
}

function buildRoleScopeFilterValues(roleScope: string | readonly string[] | undefined): string[] | undefined {
  if (roleScope === undefined) return undefined;
  const raw = typeof roleScope === "string" ? [roleScope] : [...roleScope];
  const scopes = raw.map((scope) => scope.trim()).filter((scope) => scope.length > 0);
  if (scopes.length === 0) return undefined;
  return [...new Set([...scopes, PROJECT_MEMORY_ALL_ROLES])];
}

export async function embedProjectMemoryText(ai: Pick<Ai, "run">, text: string): Promise<number[]> {
  const output = await ai.run(PROJECT_MEMORY_EMBEDDING_MODEL, { text: [text] });
  const vector = "data" in output ? output.data[0] : undefined;
  if (vector?.length !== PROJECT_MEMORY_EMBEDDING_DIMENSIONS) {
    throw new Error(`embedding model returned no ${String(PROJECT_MEMORY_EMBEDDING_DIMENSIONS)}-dimension vector`);
  }
  return vector;
}

/**
 * Writes the entry's vector with its filter metadata. Vectorize upsert replaces the whole vector, so
 * status changes (for example a supersede) re-embed the entry. Vector IDs are the entry IDs, which
 * are unique across projects, so a delete by ID needs no namespace.
 */
export async function upsertProjectMemoryVector(
  bindings: ProjectMemoryVectorBindings,
  entry: ProjectMemoryEntry,
): Promise<void> {
  const values = await embedProjectMemoryText(bindings.ai, buildProjectMemoryEmbeddingText(entry));
  await bindings.index.upsert([
    {
      id: entry.id,
      namespace: entry.projectId,
      values,
      metadata: buildProjectMemoryVectorMetadata(entry),
    },
  ]);
}

export async function deleteProjectMemoryVector(
  bindings: Pick<ProjectMemoryVectorBindings, "index">,
  entryId: string,
): Promise<void> {
  await bindings.index.deleteByIds([entryId]);
}

/**
 * Returns candidate entry IDs in similarity order, scoped to one project's namespace. Superseded
 * entries are filtered out in Vectorize. Callers load the entries from D1 with the project ID, so a
 * stale vector for a deleted entry is dropped there.
 */
export async function searchProjectMemoryIds(
  bindings: Pick<ProjectMemoryVectorBindings, "ai" | "index">,
  projectId: string,
  { query, topK }: { readonly query: string; readonly topK: number },
  filters: ProjectMemorySearchFilters = {},
): Promise<string[]> {
  const values = await embedProjectMemoryText(bindings.ai, query);
  const roleScopeValues = buildRoleScopeFilterValues(filters.roleScope);
  const result = await bindings.index.query(values, {
    topK,
    namespace: projectId,
    returnMetadata: "none",
    returnValues: false,
    filter: {
      status: { $ne: "superseded" },
      ...(filters.kind === undefined ? {} : { kind: { $eq: filters.kind } }),
      ...(roleScopeValues === undefined ? {} : { role_scope: { $in: roleScopeValues } }),
    },
  });
  return result.matches.map((match) => match.id);
}
