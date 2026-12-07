import { globPairOverlaps, normalizePathGlob } from "./run-profile";
import {
  PROJECT_MEMORY_ALL_ROLES,
  PROJECT_MEMORY_RRF_K,
  PROJECT_MEMORY_SNIPPET_MAX,
  type ProjectMemoryEntry,
  type ProjectMemoryMatchSource,
  type ProjectMemorySearchHit,
  type ProjectMemorySearchSummary,
} from "./project-memory";

/**
 * Metadata kept on Vectorize vectors. Text stays in D1; the project is the Vectorize namespace.
 */
export type ProjectMemoryVectorMetadata = Record<"entry_id" | "kind" | "status" | "role_scope", string>;

export function buildProjectMemoryVectorMetadata(entry: ProjectMemoryEntry): ProjectMemoryVectorMetadata {
  return {
    entry_id: entry.id,
    kind: entry.kind,
    status: entry.status,
    role_scope: entry.roleScope,
  };
}

/** Text embedded for semantic search: the title carries the most weight, tags add vocabulary. */
export function buildProjectMemoryEmbeddingText(entry: Pick<ProjectMemoryEntry, "title" | "body" | "tags">): string {
  return [entry.title, entry.body, entry.tags.join(" ")].filter((part) => part.length > 0).join("\n");
}

export interface RankedMemorySourceList {
  readonly source: ProjectMemoryMatchSource;
  readonly ids: readonly string[];
}

export interface RankedMemoryCandidate {
  readonly id: string;
  readonly score: number;
  readonly matchedBy: readonly ProjectMemoryMatchSource[];
}

interface FusionState {
  score: number;
  readonly matchedBy: ProjectMemoryMatchSource[];
  bestRank: number;
  readonly order: number;
}

/** Adds one list's 1-based rank contribution to the entry's running fusion state. */
function addRank(
  byId: Map<string, FusionState>,
  id: string,
  { source, rank, k }: { readonly source: ProjectMemoryMatchSource; readonly rank: number; readonly k: number },
): void {
  const contribution = 1 / (k + rank);
  const existing = byId.get(id);
  if (!existing) {
    byId.set(id, { score: contribution, matchedBy: [source], bestRank: rank, order: byId.size });
    return;
  }
  existing.score += contribution;
  existing.bestRank = Math.min(existing.bestRank, rank);
  if (!existing.matchedBy.includes(source)) existing.matchedBy.push(source);
}

/**
 * Merges multiple ranked entry-ID lists using Reciprocal Rank Fusion (`sum(1 / (k + rank))`, 1-based).
 * Duplicates within a single list keep their best rank; ties break by best individual rank then insertion order.
 */
export function reciprocalRankFusion(
  lists: readonly RankedMemorySourceList[],
  k: number = PROJECT_MEMORY_RRF_K,
): RankedMemoryCandidate[] {
  const byId = new Map<string, FusionState>();
  for (const { source, ids } of lists) {
    const seenInList = new Set<string>();
    ids.forEach((id, index) => {
      if (!id || seenInList.has(id)) return;
      seenInList.add(id);
      addRank(byId, id, { source, rank: index + 1, k });
    });
  }

  return [...byId.entries()]
    .sort(([, left], [, right]) => {
      if (right.score !== left.score) return right.score - left.score;
      if (left.bestRank !== right.bestRank) return left.bestRank - right.bestRank;
      return left.order - right.order;
    })
    .map(([id, state]) => ({
      id,
      score: state.score,
      matchedBy: state.matchedBy,
    }));
}

/** Whether an entry with `entryRoleScope` is visible to a caller restricted to `allowedRoleScopes`. */
export function matchesProjectMemoryRoleScope(
  entryRoleScope: string,
  allowedRoleScopes: readonly string[] | undefined,
): boolean {
  if (!allowedRoleScopes || allowedRoleScopes.length === 0) return true;
  if (entryRoleScope === PROJECT_MEMORY_ALL_ROLES) return true;
  return allowedRoleScopes.includes(entryRoleScope);
}

/** Matches an entry anchor against a requested file path, directory prefix, or glob pattern. */
export function matchesProjectMemoryPath(anchor: string, queryPath: string): boolean {
  const normalizedAnchor = normalizePathGlob(anchor);
  const normalizedQuery = normalizePathGlob(queryPath);
  if (!normalizedAnchor || !normalizedQuery) return false;
  const trimmedAnchor = normalizedAnchor.replace(/\/+$/, "");
  const trimmedQuery = normalizedQuery.replace(/\/+$/, "");
  if (trimmedAnchor === trimmedQuery) return true;
  if (trimmedAnchor.startsWith(`${trimmedQuery}/`) || trimmedQuery.startsWith(`${trimmedAnchor}/`)) {
    return true;
  }
  return globPairOverlaps(normalizedQuery, normalizedAnchor);
}

export interface ProjectMemoryEntryFilter {
  readonly kind?: ProjectMemoryEntry["kind"] | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly paths?: readonly string[] | undefined;
  readonly allowedRoleScopes?: readonly string[] | undefined;
}

/**
 * Filters hydrated D1 entries for hybrid search: drops superseded entries (keeping active and
 * needs_verify) and applies kind, role_scope, tags (all required, case-insensitive), and paths
 * (any anchor matches any requested path/glob).
 */
export function filterProjectMemoryEntries(
  entries: readonly ProjectMemoryEntry[],
  filters: ProjectMemoryEntryFilter,
): ProjectMemoryEntry[] {
  const requiredTags = (filters.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter((tag) => tag.length > 0);
  const requestedPaths = (filters.paths ?? []).map((path) => path.trim()).filter((path) => path.length > 0);

  return entries.filter((entry) => {
    if (entry.status === "superseded") return false;
    if (filters.kind !== undefined && entry.kind !== filters.kind) return false;
    if (!matchesProjectMemoryRoleScope(entry.roleScope, filters.allowedRoleScopes)) return false;
    if (requiredTags.length > 0) {
      const entryTags = new Set(entry.tags.map((tag) => tag.trim().toLowerCase()));
      if (!requiredTags.every((tag) => entryTags.has(tag))) return false;
    }
    if (requestedPaths.length > 0) {
      if (entry.anchors.length === 0) return false;
      const hasMatchingAnchor = entry.anchors.some((anchor) =>
        requestedPaths.some((queryPath) => matchesProjectMemoryPath(anchor, queryPath)),
      );
      if (!hasMatchingAnchor) return false;
    }
    return true;
  });
}

export function buildProjectMemorySnippet(
  body: string,
  maxLength: number = PROJECT_MEMORY_SNIPPET_MAX,
): { readonly snippet: string; readonly bodyTruncated: boolean } {
  if (body.length <= maxLength) {
    return { snippet: body, bodyTruncated: false };
  }
  return {
    snippet: `${body.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`,
    bodyTruncated: true,
  };
}

export function toProjectMemorySearchSummary(hit: ProjectMemorySearchHit): ProjectMemorySearchSummary {
  const { snippet, bodyTruncated } = buildProjectMemorySnippet(hit.body);
  return {
    id: hit.id,
    projectId: hit.projectId,
    kind: hit.kind,
    title: hit.title,
    snippet,
    bodyTruncated,
    tags: hit.tags,
    roleScope: hit.roleScope,
    status: hit.status,
    anchors: hit.anchors,
    verifiedAt: hit.verifiedAt,
    updatedAt: hit.updatedAt,
    score: hit.score,
    matchedBy: hit.matchedBy,
  };
}
