import { z } from "zod";
import {
  DEFAULT_COMMENT_AUTHOR_TYPE,
  DEFAULT_DESCRIPTION,
  DEFAULT_IS_PUBLIC,
  DEFAULT_PROJECT_KIND,
  DEFAULT_TASK_STATUS,
  DEFAULT_WEBHOOK_ENABLED,
  DEFAULT_WEBHOOK_PROVIDER,
  RESOURCE_URL_MAX,
} from "./constants";
import { IdSchema } from "./checkpoint-schemas";
import { RoleTemplateIdSchema } from "./role-template-seeds";
import {
  DueDateSchema,
  TaskStatusSchema,
  TaskPrioritySchema,
  ProjectKindSchema,
  ProjectNameSchema,
  ProjectKeySchema,
  RunNotificationLevelSchema,
  SourceThreadIdSchema,
  TaskTitleSchema,
  DescriptionSchema,
  LabelsSchema,
  TaskOrderSchema,
  DependsOnSchema,
  ChecklistSchema,
  NeedsHumanSchema,
  ProjectResourcesSchema,
  CommentAuthorTypeSchema,
  CommentBodySchema,
  CommentAuthorSchema,
  AttachmentNameSchema,
  WebhookProviderSchema,
  WebhookNameSchema,
  WebhookMappingSchema,
} from "./schema-base";

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** Rejects patches that would change nothing. */
function hasAnyDefinedField(patch: Readonly<Record<string, unknown>>): boolean {
  return Object.values(patch).some((value) => value !== undefined);
}

const EMPTY_PATCH_MESSAGE = "Patch must contain at least one field";

export const CreateProjectInputSchema = z.strictObject({
  name: ProjectNameSchema,
  description: DescriptionSchema.default(DEFAULT_DESCRIPTION),
  kind: ProjectKindSchema.default(DEFAULT_PROJECT_KIND),
  resources: ProjectResourcesSchema.optional(),
  /** Derived from the name when omitted. */
  key: ProjectKeySchema.optional(),
  /** Default run-event notification level for tasks in this project (#BIT-290). */
  runNotificationLevel: RunNotificationLevelSchema.optional(),
});

/** `undefined` leaves a field unchanged; `resources` can be cleared with `null` or `[]`, and `archived` with `false` or `null`. */
export const UpdateProjectInputSchema = z
  .strictObject({
    name: ProjectNameSchema.optional(),
    description: DescriptionSchema.optional(),
    kind: ProjectKindSchema.optional(),
    /** Replaces the whole list. */
    resources: ProjectResourcesSchema.nullable().optional(),
    /** Changes the codes of every task in the project; numbers stay. */
    key: ProjectKeySchema.optional(),
    /** `true` archives the project; `false` or `null` recovers it. */
    archived: z.boolean().nullable().optional(),
    /** Default run-event notification level for tasks in this project; `null` resets to default (`blocked_only`). */
    runNotificationLevel: RunNotificationLevelSchema.nullable().optional(),
  })
  .refine(hasAnyDefinedField, { message: EMPTY_PATCH_MESSAGE });

export const CreateTaskInputSchema = z.strictObject({
  projectId: IdSchema,
  /** Optional explicit parent task ID within the same project. */
  parentId: IdSchema.optional(),
  title: TaskTitleSchema,
  description: DescriptionSchema.default(DEFAULT_DESCRIPTION),
  status: TaskStatusSchema.default(DEFAULT_TASK_STATUS),
  isPublic: z.boolean().default(DEFAULT_IS_PUBLIC),
  dueDate: DueDateSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  labels: LabelsSchema.optional(),
  order: TaskOrderSchema.optional(),
  checklist: ChecklistSchema.optional(),
  needsHuman: NeedsHumanSchema.optional(),
  /** Set by MCP and webhook creation; people create approved tasks. */
  pendingApproval: z.literal(true).optional(),
  dependsOn: DependsOnSchema.optional(),
  /** Per-task run-event notification level override (#BIT-290). */
  runNotificationLevel: RunNotificationLevelSchema.optional(),
  /** Conversation the task was drafted in (#BIT-275); not patchable afterwards. */
  sourceThreadId: SourceThreadIdSchema.optional(),
  /** Role template the task is assigned to (#BIT-231). */
  roleId: RoleTemplateIdSchema.optional(),
});

/** `undefined` (or a missing key) leaves a field unchanged; `null` clears an
 * optional field. Required fields are not nullable. */
export const UpdateTaskInputSchema = z
  .strictObject({
    projectId: IdSchema.optional(),
    /** Explicit parent task ID within the same project; `null` detaches, `undefined` keeps existing. */
    parentId: IdSchema.nullable().optional(),
    title: TaskTitleSchema.optional(),
    description: DescriptionSchema.optional(),
    status: TaskStatusSchema.optional(),
    isPublic: z.boolean().optional(),
    dueDate: DueDateSchema.nullable().optional(),
    priority: TaskPrioritySchema.nullable().optional(),
    labels: LabelsSchema.nullable().optional(),
    order: TaskOrderSchema.nullable().optional(),
    /** Replaces the whole checklist; `null` or `[]` removes it. */
    checklist: ChecklistSchema.nullable().optional(),
    /** `null` clears it once a person has answered. */
    needsHuman: NeedsHumanSchema.nullable().optional(),
    /** `true` returns the task to Backlog; `null` approves it. */
    pendingApproval: z.literal(true).nullable().optional(),
    /** Replaces the whole list; `null` or `[]` removes it. */
    dependsOn: DependsOnSchema.nullable().optional(),
    /** Per-task run-event notification level; `null` resets to inherit from project. */
    runNotificationLevel: RunNotificationLevelSchema.nullable().optional(),
    /** Role template the task is assigned to; `null` unassigns it (#BIT-231). */
    roleId: RoleTemplateIdSchema.nullable().optional(),
  })
  .refine(hasAnyDefinedField, { message: EMPTY_PATCH_MESSAGE })
  .transform((patch): typeof patch =>
    patch.pendingApproval === true ? { ...patch, status: DEFAULT_TASK_STATUS } : patch,
  );

export const CreateCommentInputSchema = z.strictObject({
  taskId: IdSchema,
  body: CommentBodySchema,
  authorType: CommentAuthorTypeSchema.default(DEFAULT_COMMENT_AUTHOR_TYPE),
  author: CommentAuthorSchema.optional(),
  authorId: IdSchema.optional(),
  authorAvatarUrl: z
    .url({ protocol: /^https?$/ })
    .max(RESOURCE_URL_MAX)
    .optional(),
});

export const CreateAttachmentInputSchema = z.strictObject({
  taskId: IdSchema,
  name: AttachmentNameSchema,
  mimeType: z.string().trim().min(1).max(128).optional(),
  data: z.union([
    z.custom<Uint8Array>(
      (val): val is Uint8Array =>
        val instanceof Uint8Array ||
        (ArrayBuffer.isView(val) && Object.prototype.toString.call(val) === "[object Uint8Array]"),
      { message: "Expected Uint8Array or string" },
    ),
    z.string(),
  ]),
});

export const TaskFilterSchema = z.strictObject({
  projectId: IdSchema.optional(),
});

export const CreateWebhookInputSchema = z.strictObject({
  projectId: IdSchema,
  name: WebhookNameSchema,
  provider: WebhookProviderSchema.default(DEFAULT_WEBHOOK_PROVIDER),
  enabled: z.boolean().default(DEFAULT_WEBHOOK_ENABLED),
  mapping: WebhookMappingSchema.optional(),
  defaultPriority: TaskPrioritySchema.optional(),
  defaultLabels: LabelsSchema.optional(),
  /** When true, skips pending feedback tasks for this webhook. */
  skipPendingFeedback: z.boolean().optional(),
});

export const UpdateWebhookInputSchema = z
  .strictObject({
    projectId: IdSchema.optional(),
    name: WebhookNameSchema.optional(),
    provider: WebhookProviderSchema.optional(),
    enabled: z.boolean().optional(),
    mapping: WebhookMappingSchema.nullable().optional(),
    defaultPriority: TaskPrioritySchema.nullable().optional(),
    defaultLabels: LabelsSchema.nullable().optional(),
    /** `true` skips pending feedback tasks; `false` or `null` clears the setting. */
    skipPendingFeedback: z.boolean().nullable().optional(),
    /** When true, generates a fresh secret token for this webhook. */
    regenerateToken: z.boolean().optional(),
  })
  .refine(hasAnyDefinedField, { message: EMPTY_PATCH_MESSAGE });

export const WebhookFilterSchema = z.strictObject({
  projectId: IdSchema.optional(),
});
