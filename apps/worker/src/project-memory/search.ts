import {
  NotFoundError,
  PROJECT_MEMORY_HYBRID_CANDIDATE_LIMIT,
  ProjectMemorySearchInputSchema,
  filterProjectMemoryEntries,
  matchesProjectMemoryRoleScope,
  parseOrThrow,
  reciprocalRankFusion,
  type ProjectMemoryEntry,
  type ProjectMemorySearchHit,
  type ProjectMemorySearchInput,
  type ProjectMemorySearchResponse,
} from "@bitig/core";
import type { D1ProjectMemoryStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { AppEnv } from "../app-env";
import {
  searchProjectMemoryIds,
  type ProjectMemorySearchFilters,
  type ProjectMemoryVectorBindings,
} from "./vector-index";

export interface HybridProjectMemorySearchDeps {
  readonly store: Pick<D1ProjectMemoryStore, "searchKeyword" | "getMany" | "get">;
  readonly vectors?: Pick<ProjectMemoryVectorBindings, "ai" | "index"> | undefined;
}

export interface ProjectMemoryReadOptions {
  readonly allowedRoleScopes?: readonly string[] | undefined;
}

export function resolveProjectMemoryVectorBindings(
  context: Context<AppEnv>,
): Pick<ProjectMemoryVectorBindings, "ai" | "index"> | undefined {
  const injected = context.get("projectMemoryVectors");
  if (injected) return injected;
  const ai = context.env.AI as ProjectMemoryVectorBindings["ai"] | undefined;
  const index = context.env.PROJECT_MEMORY_INDEX as ProjectMemoryVectorBindings["index"] | undefined;
  if (!ai || !index) return undefined;
  return { ai, index };
}

/** Vectorize candidates, or none when the bindings are missing or the query fails. */
async function semanticCandidates(
  vectors: HybridProjectMemorySearchDeps["vectors"],
  projectId: string,
  query: string,
  filters: ProjectMemorySearchFilters,
): Promise<string[]> {
  if (!vectors) return [];
  try {
    const search = { query, topK: PROJECT_MEMORY_HYBRID_CANDIDATE_LIMIT };
    return await searchProjectMemoryIds(vectors, projectId, search, filters);
  } catch (error: unknown) {
    console.warn("project memory semantic search unavailable; falling back to keyword results", { projectId, error });
    return [];
  }
}

/**
 * Hybrid search over one project's memory (#BIT-233):
 * 1. D1 FTS5 MATCH -> top 20 by bm25.
 * 2. Vectorize query in the project namespace filtered by kind/status/role_scope -> top 20.
 * 3. Merge ranked IDs with Reciprocal Rank Fusion.
 * 4. Load entries from D1 by ID (enforcing project isolation), apply kind/tag/paths/role_scope
 *    filters, and return top N with status (including needs_verify).
 */
export async function searchProjectMemory(
  deps: HybridProjectMemorySearchDeps,
  projectId: string,
  input: ProjectMemorySearchInput,
  options: ProjectMemoryReadOptions = {},
): Promise<ProjectMemorySearchResponse> {
  const parsed = parseOrThrow(ProjectMemorySearchInputSchema, input, "project memory search");
  const allowedRoleScopes = options.allowedRoleScopes;

  const [keywordEntries, semanticIds] = await Promise.all([
    deps.store.searchKeyword(projectId, parsed.query, PROJECT_MEMORY_HYBRID_CANDIDATE_LIMIT),
    semanticCandidates(deps.vectors, projectId, parsed.query, { kind: parsed.kind, roleScope: allowedRoleScopes }),
  ]);

  const keywordIds = keywordEntries.map((entry) => entry.id);
  const ranked = reciprocalRankFusion([
    { source: "keyword", ids: keywordIds },
    { source: "semantic", ids: semanticIds },
  ]);
  if (ranked.length === 0) {
    return { entries: [] };
  }

  const rankedById = new Map(ranked.map((candidate) => [candidate.id, candidate]));
  const loaded = await deps.store.getMany(
    projectId,
    ranked.map((candidate) => candidate.id),
  );
  const filtered = filterProjectMemoryEntries(loaded, {
    kind: parsed.kind,
    tags: parsed.tags,
    paths: parsed.paths,
    allowedRoleScopes,
  });

  const hits: ProjectMemorySearchHit[] = [];
  for (const entry of filtered) {
    const candidate = rankedById.get(entry.id);
    if (!candidate) continue;
    hits.push({
      ...entry,
      score: candidate.score,
      matchedBy: [...candidate.matchedBy],
    });
    if (hits.length >= parsed.limit) break;
  }

  return { entries: hits };
}

/**
 * Loads one full memory entry (with anchors and source fields) scoped to a single project and,
 * when applicable, the caller's allowed role scopes.
 */
export async function getProjectMemoryEntry(
  deps: Pick<HybridProjectMemorySearchDeps, "store">,
  projectId: string,
  id: string,
  options: ProjectMemoryReadOptions = {},
): Promise<ProjectMemoryEntry> {
  const trimmedId = id.trim();
  const entry = trimmedId.length > 0 ? await deps.store.get(projectId, trimmedId) : null;
  if (!entry || !matchesProjectMemoryRoleScope(entry.roleScope, options.allowedRoleScopes)) {
    throw new NotFoundError("project_memory", id);
  }
  return entry;
}
