import { z } from "zod";
import { globPairOverlaps, normalizePathGlob } from "./run-profile";

export const PROJECT_MEMORY_KINDS = [
  "architecture",
  "convention",
  "decision",
  "gotcha",
  "command",
  "glossary",
  "file_map",
] as const;

export const PROJECT_MEMORY_STATUSES = ["active", "needs_verify", "superseded"] as const;
export const PROJECT_MEMORY_MATCH_SOURCES = ["keyword", "semantic"] as const;

/** Role scope used when an entry applies to every role in the project. */
export const PROJECT_MEMORY_ALL_ROLES = "all";
export const PROJECT_MEMORY_TITLE_MAX = 200;
export const PROJECT_MEMORY_BODY_MAX = 20000;
export const PROJECT_MEMORY_TAG_MAX = 60;
export const PROJECT_MEMORY_TAGS_MAX = 50;
export const PROJECT_MEMORY_ANCHORS_MAX = 100;
export const PROJECT_MEMORY_ANCHOR_MAX = 500;
export const PROJECT_MEMORY_ROLE_SCOPE_MAX = 120;
export const PROJECT_MEMORY_REFERENCE_MAX = 200;
export const PROJECT_MEMORY_QUERY_MAX = 1000;
/** Number of top candidates pulled from each retrieval backend (FTS5 and Vectorize) before RRF (#BIT-233). */
export const PROJECT_MEMORY_HYBRID_CANDIDATE_LIMIT = 20;
export const PROJECT_MEMORY_HYBRID_DEFAULT_LIMIT = 10;
export const PROJECT_MEMORY_HYBRID_MAX_LIMIT = 50;
/** Standard Reciprocal Rank Fusion damping constant k (#BIT-233). */
export const PROJECT_MEMORY_RRF_K = 60;
export const PROJECT_MEMORY_SNIPPET_MAX = 500;

export const PROJECT_MEMORY_CONTRADICTION_REASON_MAX = 2000;

export const PROJECT_MEMORY_CONTRADICTION_ACTIONS = [
  "keep_existing",
  "apply_proposed",
  "supersede_with_proposed",
] as const;

export type ProjectMemoryKind = (typeof PROJECT_MEMORY_KINDS)[number];
export type ProjectMemoryStatus = (typeof PROJECT_MEMORY_STATUSES)[number];
export type ProjectMemoryContradictionAction = (typeof PROJECT_MEMORY_CONTRADICTION_ACTIONS)[number];

const TitleSchema = z.string().trim().min(1).max(PROJECT_MEMORY_TITLE_MAX);
const BodySchema = z.string().trim().min(1).max(PROJECT_MEMORY_BODY_MAX);
const TagsSchema = z.array(z.string().trim().min(1).max(PROJECT_MEMORY_TAG_MAX)).max(PROJECT_MEMORY_TAGS_MAX);
const AnchorsSchema = z.array(z.string().trim().min(1).max(PROJECT_MEMORY_ANCHOR_MAX))
  .max(PROJECT_MEMORY_ANCHORS_MAX);
const RoleScopeSchema = z.string().trim().min(1).max(PROJECT_MEMORY_ROLE_SCOPE_MAX);
const ReferenceSchema = z.string().trim().min(1).max(PROJECT_MEMORY_REFERENCE_MAX).nullable();

export const ProjectMemoryKindSchema = z.enum(PROJECT_MEMORY_KINDS);
export const ProjectMemoryStatusSchema = z.enum(PROJECT_MEMORY_STATUSES);
export const ProjectMemoryMatchSourceSchema = z.enum(PROJECT_MEMORY_MATCH_SOURCES);
export type ProjectMemoryMatchSource = z.output<typeof ProjectMemoryMatchSourceSchema>;

/**
 * A proposed update from the curator that contradicts an existing entry and awaits a human decision
 * (#BIT-234, #BIT-237).
 */
export const ProjectMemoryContradictionSchema = z.strictObject({
  proposedTitle: TitleSchema,
  proposedBody: BodySchema,
  proposedTags: TagsSchema.default([]),
  proposedAnchors: AnchorsSchema.default([]),
  reason: z.string().trim().min(1).max(PROJECT_MEMORY_CONTRADICTION_REASON_MAX),
  sourceTaskId: ReferenceSchema.default(null),
  sourceRoleId: ReferenceSchema.default(null),
  sourceCommit: ReferenceSchema.default(null),
  flaggedAt: z.iso.datetime(),
});

export type ProjectMemoryContradiction = z.output<typeof ProjectMemoryContradictionSchema>;

export const CreateProjectMemoryInputSchema = z.strictObject({
  kind: ProjectMemoryKindSchema,
  title: TitleSchema,
  body: BodySchema,
  tags: TagsSchema.default([]),
  roleScope: RoleScopeSchema.default(PROJECT_MEMORY_ALL_ROLES),
  sourceTaskId: ReferenceSchema.default(null),
  sourceRoleId: ReferenceSchema.default(null),
  sourceCommit: ReferenceSchema.default(null),
  anchors: AnchorsSchema.default([]),
  authoritative: z.boolean().optional(),
});

export type CreateProjectMemoryInput = z.input<typeof CreateProjectMemoryInputSchema>;

/**
 * Partial edit. `status` may only move between active and needs_verify; superseding is a
 * separate operation so the replacement link is always written with it.
 */
export const UpdateProjectMemoryInputSchema = z.strictObject({
  kind: ProjectMemoryKindSchema.optional(),
  title: TitleSchema.optional(),
  body: BodySchema.optional(),
  tags: TagsSchema.optional(),
  roleScope: RoleScopeSchema.optional(),
  status: z.enum(["active", "needs_verify"]).optional(),
  anchors: AnchorsSchema.optional(),
  sourceCommit: ReferenceSchema.optional(),
  verifiedAt: z.iso.datetime().nullable().optional(),
  authoritative: z.boolean().optional(),
  contradiction: ProjectMemoryContradictionSchema.nullable().optional(),
});

export type UpdateProjectMemoryInput = z.input<typeof UpdateProjectMemoryInputSchema>;

export const ResolveProjectMemoryContradictionInputSchema = z.strictObject({
  action: z.enum(PROJECT_MEMORY_CONTRADICTION_ACTIONS),
  title: TitleSchema.optional(),
  body: BodySchema.optional(),
  tags: TagsSchema.optional(),
  anchors: AnchorsSchema.optional(),
});

export type ResolveProjectMemoryContradictionInput = z.input<
  typeof ResolveProjectMemoryContradictionInputSchema
>;

export const ProjectMemoryEntrySchema = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  kind: ProjectMemoryKindSchema,
  title: z.string(),
  body: z.string(),
  tags: z.array(z.string()),
  roleScope: z.string(),
  status: ProjectMemoryStatusSchema,
  sourceTaskId: z.string().nullable(),
  sourceRoleId: z.string().nullable(),
  sourceCommit: z.string().nullable(),
  supersededBy: z.string().nullable(),
  verifiedAt: z.string().nullable(),
  updatedAt: z.string(),
  anchors: z.array(z.string()),
  authoritative: z.boolean().optional(),
  contradiction: ProjectMemoryContradictionSchema.nullable().optional(),
});

export type ProjectMemoryEntry = z.output<typeof ProjectMemoryEntrySchema>;

export const ProjectMemorySearchInputSchema = z.strictObject({
  query: z.string().trim().min(1).max(PROJECT_MEMORY_QUERY_MAX),
  kind: ProjectMemoryKindSchema.optional(),
  tags: TagsSchema.optional(),
  paths: AnchorsSchema.optional(),
  limit: z.number().int().min(1).max(PROJECT_MEMORY_HYBRID_MAX_LIMIT).default(PROJECT_MEMORY_HYBRID_DEFAULT_LIMIT),
});

export type ProjectMemorySearchInput = z.input<typeof ProjectMemorySearchInputSchema>;
export type ParsedProjectMemorySearchInput = z.output<typeof ProjectMemorySearchInputSchema>;

export const ProjectMemorySearchHitSchema = z.strictObject({
  ...ProjectMemoryEntrySchema.shape,
  score: z.number(),
  matchedBy: z.array(ProjectMemoryMatchSourceSchema),
});

export type ProjectMemorySearchHit = z.output<typeof ProjectMemorySearchHitSchema>;

export const ProjectMemorySearchSummarySchema = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  kind: ProjectMemoryKindSchema,
  title: z.string(),
  snippet: z.string(),
  bodyTruncated: z.boolean(),
  tags: z.array(z.string()),
  roleScope: z.string(),
  status: ProjectMemoryStatusSchema,
  anchors: z.array(z.string()),
  verifiedAt: z.string().nullable(),
  updatedAt: z.string(),
  score: z.number(),
  matchedBy: z.array(ProjectMemoryMatchSourceSchema),
});

export type ProjectMemorySearchSummary = z.output<typeof ProjectMemorySearchSummarySchema>;

export const ProjectMemorySearchResponseSchema = z.strictObject({
  entries: z.array(ProjectMemorySearchHitSchema),
});

export type ProjectMemorySearchResponse = z.output<typeof ProjectMemorySearchResponseSchema>;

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

/**
 * Merges multiple ranked entry-ID lists using Reciprocal Rank Fusion (`sum(1 / (k + rank))`, 1-based).
 * Duplicates within a single list keep their best rank; ties break by best individual rank then insertion order.
 */
export function reciprocalRankFusion(
  lists: readonly RankedMemorySourceList[],
  k: number = PROJECT_MEMORY_RRF_K,
): RankedMemoryCandidate[] {
  const byId = new Map<string, {
    score: number;
    matchedBy: ProjectMemoryMatchSource[];
    bestRank: number;
    order: number;
  }>();
  let order = 0;

  for (const list of lists) {
    const seenInList = new Set<string>();
    for (let index = 0; index < list.ids.length; index += 1) {
      const id = list.ids[index];
      if (!id || seenInList.has(id)) continue;
      seenInList.add(id);
      const rank = index + 1;
      const contribution = 1 / (k + rank);
      const existing = byId.get(id);
      if (existing) {
        existing.score += contribution;
        if (!existing.matchedBy.includes(list.source)) {
          existing.matchedBy.push(list.source);
        }
        if (rank < existing.bestRank) {
          existing.bestRank = rank;
        }
      } else {
        byId.set(id, {
          score: contribution,
          matchedBy: [list.source],
          bestRank: rank,
          order,
        });
        order += 1;
      }
    }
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
  const requiredTags = (filters.tags ?? [])
    .map((tag) => tag.trim().toLowerCase())
    .filter((tag) => tag.length > 0);
  const requestedPaths = (filters.paths ?? [])
    .map((path) => path.trim())
    .filter((path) => path.length > 0);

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

