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

const TitleSchema = z.string().trim().min(1).max(PROJECT_MEMORY_TITLE_MAX);
const BodySchema = z.string().trim().min(1).max(PROJECT_MEMORY_BODY_MAX);
const TagsSchema = z.array(z.string().trim().min(1).max(PROJECT_MEMORY_TAG_MAX)).max(PROJECT_MEMORY_TAGS_MAX);
const AnchorsSchema = z.array(z.string().trim().min(1).max(PROJECT_MEMORY_ANCHOR_MAX))
  .max(PROJECT_MEMORY_ANCHORS_MAX);
const RoleScopeSchema = z.string().trim().min(1).max(PROJECT_MEMORY_ROLE_SCOPE_MAX);
const ReferenceSchema = z.string().trim().min(1).max(PROJECT_MEMORY_REFERENCE_MAX).nullable();

export const ProjectMemoryKindSchema = z.enum(PROJECT_MEMORY_KINDS);
export const ProjectMemoryStatusSchema = z.enum(PROJECT_MEMORY_STATUSES);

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
});

export type UpdateProjectMemoryInput = z.input<typeof UpdateProjectMemoryInputSchema>;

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
});

export type ProjectMemoryEntry = z.output<typeof ProjectMemoryEntrySchema>;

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
