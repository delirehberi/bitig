import { z } from "zod";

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
const AnchorsSchema = z.array(z.string().trim().min(1).max(PROJECT_MEMORY_ANCHOR_MAX)).max(PROJECT_MEMORY_ANCHORS_MAX);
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

export type ResolveProjectMemoryContradictionInput = z.input<typeof ResolveProjectMemoryContradictionInputSchema>;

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
