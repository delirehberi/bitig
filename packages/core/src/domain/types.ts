import type { z } from "zod";
import type {
  AttachmentMimeTypeSchema,
  AttachmentSchema,
  CheckpointSchema,
  CheckpointStatusSchema,
  StateSnapshotSchema,
  SaveCheckpointInputSchema,
  ChecklistItemSchema,
  CommentAuthorTypeSchema,
  CommentSchema,
  CreateAttachmentInputSchema,
  CreateCommentInputSchema,
  CreateProjectInputSchema,
  CreateTaskInputSchema,
  CreateWebhookInputSchema,
  HierarchyModeSchema,
  ProjectKindSchema,
  ProjectResourceSchema,
  ProjectSchema,
  ResourceTypeSchema,
  RunNotificationLevelSchema,
  TaskActivityActionSchema,
  TaskActivityEntrySchema,
  TaskFilterSchema,
  TaskPrioritySchema,
  TaskSchema,
  TaskStatusSchema,
  UpdateProjectInputSchema,
  UpdateTaskInputSchema,
  UpdateWebhookInputSchema,
  WebhookFilterSchema,
  WebhookMappingSchema,
  WebhookProviderSchema,
  WebhookSchema,
  ProjectBundleSchema,
  BackupBundleSchema,
} from "./schemas";

export type HierarchyMode = z.output<typeof HierarchyModeSchema>;
export type Project = z.output<typeof ProjectSchema>;
export type Checkpoint = z.output<typeof CheckpointSchema>;
export type CheckpointStatus = z.output<typeof CheckpointStatusSchema>;
export type StateSnapshot = z.output<typeof StateSnapshotSchema>;
export type SaveCheckpointInput = z.input<typeof SaveCheckpointInputSchema>;
export type Task = z.output<typeof TaskSchema>;
export type TaskStatus = z.output<typeof TaskStatusSchema>;
export type TaskPriority = z.output<typeof TaskPrioritySchema>;
export type RunNotificationLevel = z.output<typeof RunNotificationLevelSchema>;
export type TaskActivityAction = z.output<typeof TaskActivityActionSchema>;
export type TaskActivityEntry = z.output<typeof TaskActivityEntrySchema>;
export type ProjectKind = z.output<typeof ProjectKindSchema>;
export type ChecklistItem = z.output<typeof ChecklistItemSchema>;
export type ProjectResource = z.output<typeof ProjectResourceSchema>;
export type ResourceType = z.output<typeof ResourceTypeSchema>;
export type Comment = z.output<typeof CommentSchema>;
export type CommentAuthorType = z.output<typeof CommentAuthorTypeSchema>;
export type Attachment = z.output<typeof AttachmentSchema>;
export type AttachmentMimeType = z.output<typeof AttachmentMimeTypeSchema>;
export interface AttachmentContent extends Attachment {
  readonly data: Uint8Array;
}
export type Webhook = z.output<typeof WebhookSchema>;
export type WebhookProvider = z.output<typeof WebhookProviderSchema>;
export type WebhookMapping = z.output<typeof WebhookMappingSchema>;

export type ProjectBundle = z.output<typeof ProjectBundleSchema>;
export type BackupBundle = z.output<typeof BackupBundleSchema>;

/** Caller-facing inputs: fields with defaults are optional. */
export type CreateProjectInput = z.input<typeof CreateProjectInputSchema>;
export type UpdateProjectInput = z.input<typeof UpdateProjectInputSchema>;
export type CreateTaskInput = z.input<typeof CreateTaskInputSchema>;
export type UpdateTaskInput = z.input<typeof UpdateTaskInputSchema>;
export type TaskFilter = z.input<typeof TaskFilterSchema>;
export type CreateCommentInput = z.input<typeof CreateCommentInputSchema>;
export type CreateAttachmentInput = z.input<typeof CreateAttachmentInputSchema>;
export type CreateWebhookInput = z.input<typeof CreateWebhookInputSchema>;
export type UpdateWebhookInput = z.input<typeof UpdateWebhookInputSchema>;
export type WebhookFilter = z.input<typeof WebhookFilterSchema>;

/** Inputs after validation and defaulting. */
export type ParsedCreateProjectInput = z.output<typeof CreateProjectInputSchema>;
export type ParsedUpdateProjectInput = z.output<typeof UpdateProjectInputSchema>;
export type ParsedCreateTaskInput = z.output<typeof CreateTaskInputSchema>;
export type ParsedUpdateTaskInput = z.output<typeof UpdateTaskInputSchema>;
export type ParsedCreateCommentInput = z.output<typeof CreateCommentInputSchema>;
export type ParsedCreateAttachmentInput = z.output<typeof CreateAttachmentInputSchema>;
export type ParsedCreateWebhookInput = z.output<typeof CreateWebhookInputSchema>;
export type ParsedUpdateWebhookInput = z.output<typeof UpdateWebhookInputSchema>;

