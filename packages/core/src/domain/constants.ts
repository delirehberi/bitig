/**
 * Domain vocabulary and field limits shared by every storage adapter.
 * Adapters must not hard-code these values; persistence layers (D1 check
 * constraints, frontmatter validation) derive from them.
 */

export const TASK_STATUSES = ["todo", "in_progress", "done", "archived"] as const;
export const HIERARCHY_MODES = ["legacy", "explicit"] as const;
export const DEFAULT_HIERARCHY_MODE = "explicit" satisfies (typeof HIERARCHY_MODES)[number];
export const CHECKPOINT_STATUSES = ["PENDING", "IN_PROGRESS", "WAITING_HUMAN_APPROVAL", "COMPLETED", "FAILED"] as const;
export const CHECKPOINT_SUMMARY_MAX = 500;
export const CHECKPOINT_INSTRUCTIONS_MAX = 4000;
export const CHECKPOINT_ITEMS_MAX = 20;
export const CHECKPOINT_ARTIFACT_MAX = 1024;
export const CHECKPOINT_VALUE_MAX = 500;
export const CHECKPOINT_KEY_MAX = 64;
export const CHECKPOINT_HISTORY_MAX = 10;
export const CHECKPOINT_GOAL_MAX = 4000;
export const DEFAULT_TASK_STATUS = "todo" satisfies (typeof TASK_STATUSES)[number];
export const COMPLETED_TASK_STATUS = "done" satisfies (typeof TASK_STATUSES)[number];

/** Ordered lowest to highest. */
export const TASK_PRIORITIES = ["trivial", "low", "medium", "high", "urgent"] as const;

export const PROJECT_KINDS = ["paid", "hobby", "open_source", "personal", "internal"] as const;
export const DEFAULT_PROJECT_KIND = "hobby" satisfies (typeof PROJECT_KINDS)[number];

/**
 * Per-task notification level for run events (#BIT-290).
 * Controls notifications only; never changes what the timeline records.
 */
export const RUN_NOTIFICATION_LEVELS = ["silent", "blocked_only", "milestones"] as const;
export const DEFAULT_RUN_NOTIFICATION_LEVEL = "blocked_only" satisfies (typeof RUN_NOTIFICATION_LEVELS)[number];

export const DEFAULT_DESCRIPTION = "";
export const DEFAULT_IS_PUBLIC = false;

export const PROJECT_NAME_MAX = 200;

/**
 * Ticket codes: a project key (`BIT`) and a per-project task number make a code like `BIT-12`.
 * Keys are uppercase, start with a letter and are unique across projects.
 */
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;
/** Letters taken from the project name when no key is given. */
export const DERIVED_PROJECT_KEY_LENGTH = 3;
/** Used when the name has too few letters or digits to derive a key from. */
export const FALLBACK_PROJECT_KEY = "PRJ";
export const TASK_TITLE_MAX = 500;
export const DESCRIPTION_MAX = 50_000;
export const LABEL_MAX = 64;
export const LABELS_MAX_COUNT = 32;
/** How many other tasks one task can wait on. */
export const DEPENDS_ON_MAX_COUNT = 100;


/** Subtasks: a task's checklist. Items are ordered by position; an empty list is stored as no list. */
export const CHECKLIST_ITEM_TEXT_MAX = 500;
export const CHECKLIST_MAX_ITEMS = 200;
/** Run plan step states. `skipped` has no field of its own: it is stored as a done step with the reason in a comment. */
export const PLAN_STEP_STATUSES = ["todo", "doing", "done", "skipped"] as const;

/** Human in the loop: what a task needs from a person. A task without it needs nobody. */
export const NEEDS_HUMAN_MAX = 2000;
export const SOURCE_THREAD_ID_MAX = 256;

/**
 * LLM / actor attribution on tasks: records who created, started, completed, or updated a task,
 * plus an ordered history of touches.
 */
export const TASK_ACTOR_MAX = 100;
export const TASK_ACTIVITY_MAX_ITEMS = 200;
export const TASK_ACTIVITY_ACTIONS = [
  "created",
  "status_changed",
  "updated",
  "completed",
  "dependency_override",
] as const;

/** Actor recorded for a person's dependency override when the request names nobody. */
export const DEFAULT_OVERRIDE_ACTOR = "person";

/** Links from a project to outside resources (repository, issue tracker, designs...). */
export const RESOURCE_TYPES = [
  "repository",
  "issue_tracker",
  "design",
  "documentation",
  "other",
] as const;
export const RESOURCE_LABEL_MAX = 200;
export const RESOURCE_URL_MAX = 2048;
export const RESOURCES_MAX_COUNT = 50;

/**
 * Comments on a task: notes people and agents leave over time, oldest first. Agents use them to
 * keep context on a task; a person answers a question an agent asked by commenting.
 */
export const COMMENT_AUTHOR_TYPES = ["human", "agent"] as const;
export const DEFAULT_COMMENT_AUTHOR_TYPE = "human" satisfies (typeof COMMENT_AUTHOR_TYPES)[number];
export const COMMENT_BODY_MAX = 20_000;
export const COMMENT_AUTHOR_MAX = 100;

/**
 * Task attachments: Markdown notes, screenshots/images, logs, and supporting files attached to a task.
 */
export const ATTACHMENT_NAME_MAX = 255;
/** Maximum size of a single attached file (4 MiB). */
export const ATTACHMENT_MAX_BYTES = 4 * 1024 * 1024;
/** Maximum combined size of all files attached to one task (20 MiB). */
export const ATTACHMENT_TASK_MAX_BYTES = 20 * 1024 * 1024;
/** Maximum number of files attached to one task. */
export const ATTACHMENT_TASK_MAX_COUNT = 20;
export const ATTACHMENT_MIME_TYPES = [
  "text/markdown",
  "text/plain",
  "text/csv",
  "application/json",
  "application/yaml",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
  "application/zip",
  "application/gzip",
  "application/octet-stream",
] as const;
export const DEFAULT_ATTACHMENT_MIME_TYPE = "application/octet-stream" satisfies (typeof ATTACHMENT_MIME_TYPES)[number];

/**
 * Incoming webhooks: external services (Sentry, Jira, GitHub, or generic JSON) post payloads to
 * `/webhooks/:token` to create tasks in a project.
 */
export const WEBHOOK_PROVIDERS = ["generic", "sentry", "jira", "github"] as const;
export const DEFAULT_WEBHOOK_PROVIDER = "generic" satisfies (typeof WEBHOOK_PROVIDERS)[number];
export const DEFAULT_WEBHOOK_ENABLED = true;
export const WEBHOOK_NAME_MAX = 200;
export const WEBHOOK_MAPPING_PATH_MAX = 200;
export const WEBHOOK_TOKEN_PREFIX = "whk_";
export const WEBHOOK_TOKEN_PATTERN = /^whk_[0-9a-f]{32,64}$/;
