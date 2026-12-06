import { z } from "zod";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MIME_TYPES,
  ATTACHMENT_NAME_MAX,
  CHECKLIST_ITEM_TEXT_MAX,
  CHECKLIST_MAX_ITEMS,
  PLAN_STEP_STATUSES,
  COMMENT_AUTHOR_MAX,
  COMMENT_AUTHOR_TYPES,
  COMMENT_BODY_MAX,
  DESCRIPTION_MAX,
  HIERARCHY_MODES,
  LABELS_MAX_COUNT,
  DEPENDS_ON_MAX_COUNT,
  LABEL_MAX,
  NEEDS_HUMAN_MAX,
  SOURCE_THREAD_ID_MAX,
  PROJECT_KINDS,
  PROJECT_KEY_PATTERN,
  PROJECT_NAME_MAX,
  RESOURCES_MAX_COUNT,
  RESOURCE_LABEL_MAX,
  RESOURCE_TYPES,
  RESOURCE_URL_MAX,
  RUN_NOTIFICATION_LEVELS,
  TASK_ACTIVITY_ACTIONS,
  TASK_ACTIVITY_MAX_ITEMS,
  TASK_ACTOR_MAX,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TITLE_MAX,
  WEBHOOK_MAPPING_PATH_MAX,
  WEBHOOK_NAME_MAX,
  WEBHOOK_PROVIDERS,
  WEBHOOK_TOKEN_PATTERN,
} from "./constants";
import { IdSchema, TaskActorSchema, TimestampSchema } from "./checkpoint-schemas";
import { RoleTemplateIdSchema } from "./role-template-seeds";

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const HierarchyModeSchema = z.enum(HIERARCHY_MODES);

/** Calendar date `YYYY-MM-DD`; zod's regex rejects impossible dates (e.g. Feb 30). */
export const DueDateSchema = z.iso.date();

export const TaskStatusSchema = z.enum(TASK_STATUSES);
export const TaskPrioritySchema = z.enum(TASK_PRIORITIES);
export const ProjectKindSchema = z.enum(PROJECT_KINDS);
export const RunNotificationLevelSchema = z.enum(RUN_NOTIFICATION_LEVELS);

export const ProjectNameSchema = z.string().trim().min(1).max(PROJECT_NAME_MAX);

/** Project key for ticket codes, e.g. `BIT`. Input is trimmed and uppercased. */
export const ProjectKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(PROJECT_KEY_PATTERN, "Project key must be 2-10 letters or digits and start with a letter");

/** A task's number within its project; with the project key it forms the ticket code. */
const TaskNumberSchema = z.int().positive();
export const TaskTitleSchema = z.string().trim().min(1).max(TASK_TITLE_MAX);
export const DescriptionSchema = z.string().trim().max(DESCRIPTION_MAX);
const LabelSchema = z.string().trim().min(1).max(LABEL_MAX);

export const LabelsSchema = z
  .array(LabelSchema)
  .max(LABELS_MAX_COUNT)
  .refine((labels) => new Set(labels).size === labels.length, {
    message: "Labels must be unique",
  });

export const TaskOrderSchema = z.number();

/**
 * IDs of the tasks a task waits on. IDs, not codes, because a code changes when a task moves
 * project or its project key changes. Existence and cycles are checked by storage
 * (`assertTaskDependencies`), since they depend on the other tasks.
 */
export const DependsOnSchema = z
  .array(IdSchema)
  .max(DEPENDS_ON_MAX_COUNT)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: "Dependencies must be unique",
  });

/** One subtask. Its position in the checklist is its order. */
export const ChecklistItemSchema = z.strictObject({
  text: z.string().trim().min(1).max(CHECKLIST_ITEM_TEXT_MAX),
  done: z.boolean(),
  /** Set when work on this subtask explicitly started. */
  startedAt: TimestampSchema.exactOptional(),
  /** Set when this subtask was marked done; omitted while unchecked. */
  completedAt: TimestampSchema.exactOptional(),
});

export const ChecklistSchema = z.array(ChecklistItemSchema).max(CHECKLIST_MAX_ITEMS);

export const PlanStepStatusSchema = z.enum(PLAN_STEP_STATUSES);

/** Steps for a new run plan, in order. Each step is one checklist item's text. */
export const PlanStepsSchema = z.array(ChecklistItemSchema.shape.text).min(1).max(CHECKLIST_MAX_ITEMS);

/** Why a task needs a person, e.g. a decision or an approval. Set means the task waits on a human. */
export const NeedsHumanSchema = z.string().trim().min(1).max(NEEDS_HUMAN_MAX);

const TaskActivityActionSchema = z.enum(TASK_ACTIVITY_ACTIONS);

/** ID of the conversation (project T3 thread) a task was drafted in (#BIT-275). */
export const SourceThreadIdSchema = z.string().trim().min(1).max(SOURCE_THREAD_ID_MAX);

/** One recorded LLM/actor touch on a task, in chronological order. */
export const TaskActivityEntrySchema = z.strictObject({
  action: TaskActivityActionSchema,
  actor: TaskActorSchema,
  timestamp: TimestampSchema,
  userId: IdSchema.exactOptional(),
  userAvatarUrl: z
    .url({ protocol: /^https?$/ })
    .max(RESOURCE_URL_MAX)
    .exactOptional(),
  fromStatus: TaskStatusSchema.exactOptional(),
  toStatus: TaskStatusSchema.exactOptional(),
  /** On `dependency_override`: the unfinished dependencies (ticket codes, or IDs without one) a person overrode. */
  blockedBy: z.array(z.string().trim().min(1).max(TASK_ACTOR_MAX)).min(1).max(DEPENDS_ON_MAX_COUNT).exactOptional(),
});

const TaskActivitySchema = z.array(TaskActivityEntrySchema).max(TASK_ACTIVITY_MAX_ITEMS);

export const ResourceTypeSchema = z.enum(RESOURCE_TYPES);

/** Only web links: other schemes (javascript:, file:) are never stored or rendered. */
const ResourceUrlSchema = z.url({ protocol: /^https?$/ }).max(RESOURCE_URL_MAX);

/** A link from a project to something outside Bitig. Its position in the list is its order. */
export const ProjectResourceSchema = z.strictObject({
  type: ResourceTypeSchema,
  label: z.string().trim().min(1).max(RESOURCE_LABEL_MAX),
  url: ResourceUrlSchema,
});

export const ProjectResourcesSchema = z.array(ProjectResourceSchema).max(RESOURCES_MAX_COUNT);

export const CommentAuthorTypeSchema = z.enum(COMMENT_AUTHOR_TYPES);
/** Markdown text. Whitespace around it is trimmed; a blank comment is rejected. */
export const CommentBodySchema = z.string().trim().min(1).max(COMMENT_BODY_MAX);
/** A display name such as `Emre` or `claude`; never used for access control. */
export const CommentAuthorSchema = z.string().trim().min(1).max(COMMENT_AUTHOR_MAX);

/**
 * Display file name of an attachment (e.g. `spec.md`, `screenshot.png`).
 * Rejects path separators, relative path segments, and control characters.
 */
export const AttachmentNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(ATTACHMENT_NAME_MAX)
  .refine(
    (name) =>
      name !== "." &&
      name !== ".." &&
      !name.includes("/") &&
      !name.includes("\\") &&
      // eslint-disable-next-line no-control-regex
      !/[\x00-\x1f\x7f]/.test(name),
    "Attachment name must not contain path separators or control characters",
  );

export const AttachmentMimeTypeSchema = z.enum(ATTACHMENT_MIME_TYPES);
const AttachmentSizeSchema = z.int().positive().max(ATTACHMENT_MAX_BYTES);

export const WebhookProviderSchema = z.enum(WEBHOOK_PROVIDERS);
export const WebhookNameSchema = z.string().trim().min(1).max(WEBHOOK_NAME_MAX);
export const WebhookTokenSchema = z.string().regex(WEBHOOK_TOKEN_PATTERN, "Invalid webhook token");
const WebhookMappingPathSchema = z.string().trim().min(1).max(WEBHOOK_MAPPING_PATH_MAX);
const WebhookTriggerCountSchema = z.int().nonnegative();

/**
 * Custom dot-path mappings from an incoming JSON webhook payload to Bitig task fields
 * (e.g. `{ title: "issue.fields.summary", description: "issue.fields.description" }`).
 */
export const WebhookMappingSchema = z.strictObject({
  title: WebhookMappingPathSchema.exactOptional(),
  description: WebhookMappingPathSchema.exactOptional(),
  priority: WebhookMappingPathSchema.exactOptional(),
  labels: WebhookMappingPathSchema.exactOptional(),
});

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

export const ProjectSchema = z.strictObject({
  id: IdSchema,
  name: ProjectNameSchema,
  description: DescriptionSchema,
  kind: ProjectKindSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  /** Never empty: an empty list is stored as no resources. */
  resources: ProjectResourcesSchema.min(1).exactOptional(),
  /** Set on every new project; projects created before ticket codes may lack one until backfilled. */
  key: ProjectKeySchema.exactOptional(),
  /** Set while the project is archived; omitted on active projects. */
  archived: z.literal(true).exactOptional(),
  /** Default run-event notification level for tasks in this project (#BIT-290); omitted means `blocked_only`. */
  runNotificationLevel: RunNotificationLevelSchema.exactOptional(),
});

export const TaskSchema = z.strictObject({
  id: IdSchema,
  projectId: IdSchema,
  /** Explicit parent task ID within the same project; omitted when unparented. */
  parentId: IdSchema.exactOptional(),
  title: TaskTitleSchema,
  description: DescriptionSchema,
  status: TaskStatusSchema,
  isPublic: z.boolean(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  // Unset optional fields are omitted entirely (exactOptionalPropertyTypes).
  /** Set when the task first enters `in_progress` (or is created already active/done); cleared if reset to `todo`. */
  startedAt: TimestampSchema.exactOptional(),
  /** Set when the task enters `done`; cleared if reopened to `todo` or `in_progress`. */
  completedAt: TimestampSchema.exactOptional(),
  /** Actor/LLM that created the task, when created by an attributed caller. */
  createdBy: TaskActorSchema.exactOptional(),
  /** Actor/LLM that moved the task into `in_progress` (or created it active/done); cleared if reset to `todo`. */
  startedBy: TaskActorSchema.exactOptional(),
  /** Actor/LLM that marked the task `done`; cleared if reopened to `todo` or `in_progress`. */
  completedBy: TaskActorSchema.exactOptional(),
  /** Actor/LLM that performed the most recent attributed touch on the task. */
  updatedBy: TaskActorSchema.exactOptional(),
  /** Chronological history of attributed touches on the task; omitted when empty. */
  activity: TaskActivitySchema.min(1).exactOptional(),
  dueDate: DueDateSchema.exactOptional(),
  priority: TaskPrioritySchema.exactOptional(),
  labels: LabelsSchema.exactOptional(),
  order: TaskOrderSchema.exactOptional(),
  /** Never empty: an empty checklist is stored as no checklist. */
  checklist: ChecklistSchema.min(1).exactOptional(),
  /** Set while the task waits on a person; the text says what it needs. */
  needsHuman: NeedsHumanSchema.exactOptional(),
  /** Set while an agent- or webhook-created task waits for a person to approve it; omitted once approved. */
  pendingApproval: z.literal(true).exactOptional(),
  /** Tasks this one waits on. Never empty: an empty list is stored as none. */
  dependsOn: DependsOnSchema.min(1).exactOptional(),
  /** Assigned by storage, never by callers; tasks created before ticket codes may lack one until backfilled. */
  number: TaskNumberSchema.exactOptional(),
  /** Number of comments on the task; omitted when zero. */
  commentCount: z.int().positive().exactOptional(),
  /** Number of file attachments on the task; omitted when zero. */
  attachmentCount: z.int().positive().exactOptional(),
  /** Per-task run-event notification level override (#BIT-290); omitted inherits from the project. */
  runNotificationLevel: RunNotificationLevelSchema.exactOptional(),
  /** Conversation (project T3 thread) the task was drafted in; set once at creation (#BIT-275). */
  sourceThreadId: SourceThreadIdSchema.exactOptional(),
  /** Role template the task is assigned to; omitted when unassigned (#BIT-231). */
  roleId: RoleTemplateIdSchema.exactOptional(),
});

/** A note on a task. Comments are never edited: they are added and deleted. */
export const CommentSchema = z.strictObject({
  id: IdSchema,
  taskId: IdSchema,
  body: CommentBodySchema,
  /** Whether a person or an agent wrote it. */
  authorType: CommentAuthorTypeSchema,
  createdAt: TimestampSchema,
  author: CommentAuthorSchema.exactOptional(),
  authorId: IdSchema.exactOptional(),
  authorAvatarUrl: z
    .url({ protocol: /^https?$/ })
    .max(RESOURCE_URL_MAX)
    .exactOptional(),
});

/** Metadata for a file attached to a task. Binary content is fetched via `getAttachment`. */
export const AttachmentSchema = z.strictObject({
  id: IdSchema,
  taskId: IdSchema,
  name: AttachmentNameSchema,
  mimeType: AttachmentMimeTypeSchema,
  size: AttachmentSizeSchema,
  createdAt: TimestampSchema,
  createdBy: TaskActorSchema.exactOptional(),
});

/** An incoming or project webhook endpoint bound to a project. */
export const WebhookSchema = z.strictObject({
  id: IdSchema,
  projectId: IdSchema,
  name: WebhookNameSchema,
  provider: WebhookProviderSchema,
  token: WebhookTokenSchema,
  enabled: z.boolean(),
  triggerCount: WebhookTriggerCountSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  mapping: WebhookMappingSchema.exactOptional(),
  defaultPriority: TaskPrioritySchema.exactOptional(),
  defaultLabels: LabelsSchema.exactOptional(),
  /** When true, pending feedback tasks are skipped for this webhook; omitted when false. */
  skipPendingFeedback: z.boolean().exactOptional(),
  lastTriggeredAt: TimestampSchema.exactOptional(),
});
