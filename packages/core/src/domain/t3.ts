import { z } from "zod";
import {
  formatLaunchPromptAttachmentSections,
  formatT3CommentAttachmentContext,
  type PromptAttachment,
  type T3CommentAttachmentInfo,
} from "./attachments";
import { CommentAuthorSchema, CommentBodySchema, HierarchyModeSchema, IdSchema, TaskActorSchema, TimestampSchema } from "./schemas";
import type { Checkpoint, Comment, Project, Task } from "./types";
import type { AgentRunChild } from "./run-profile";
import type { ProviderHealthEntry, T3ContinueModelOption } from "./provider-failover";
import { COMMENT_BODY_MAX, NEEDS_HUMAN_MAX } from "./constants";
import { PendingApprovalSchema, formatApprovalGatesSection, type ApprovalGate } from "./approval-gates";
import { blockingTasks } from "./dependencies";
import { compareTasks } from "./entities";
import { BitigError, ERROR_CODES, ValidationError } from "./errors";
import { ProjectProposalSchema } from "./project-proposal";
import { isPendingFeedbackTask } from "./feedback";
import { HOST_PROJECTS_ROOT_CONTAINER, HOST_PROJECTS_ROOT_USER, HostFolderPathSchema } from "./host-folder";
import { withTaskCodes, type TaskWithCode } from "./ticket-codes";

export const T3_HOST_KINDS = ["user", "container"] as const;
export type T3HostKind = (typeof T3_HOST_KINDS)[number];
export const T3HostKindSchema = z.enum(T3_HOST_KINDS);

export const T3_HOST_ID_MAX = 200;
export const T3_HOST_LABEL_MAX = 200;
export const T3HostIdSchema = z.string().trim().min(1).max(T3_HOST_ID_MAX);
export const T3HostLabelSchema = z.string().trim().min(1).max(T3_HOST_LABEL_MAX);

/** Default projects root on a T3 host (`~/www` on user-owned hosts, `/var/www` on managed containers, #BIT-146). */
export function defaultT3HostProjectsRoot(kind: T3HostKind = "user"): string {
  return kind === "container" ? HOST_PROJECTS_ROOT_CONTAINER : HOST_PROJECTS_ROOT_USER;
}

export const AGENT_RUN_STATES = [
  "queued",
  "working",
  "waiting_for_approval",
  /** The session handed a related task to a child T3 session and waits for it to finish (#BIT-141). */
  "waiting_subagent",
  /**
   * Bitig owns the run until `resume_at` (BIT-294): it waits for a same-provider retry or a provider
   * switch (#BIT-297), or for every provider at its level to come back (#BIT-299).
   */
  "limited",
  "finished",
  "failed",
  "stopped",
  "offline",
] as const;

export type AgentRunState = (typeof AGENT_RUN_STATES)[number];
export const AgentRunStateSchema = z.enum(AGENT_RUN_STATES);

/**
 * `limited` counts as active for its task and for umbrella batches (#BIT-299), but it holds no host
 * slot: the work queue's host cap lists its own slot-holding states.
 */
export const ACTIVE_AGENT_RUN_STATES = ["queued", "working", "waiting_for_approval", "waiting_subagent", "limited"] as const;
export type ActiveAgentRunState = (typeof ACTIVE_AGENT_RUN_STATES)[number];

/**
 * Whether a T3 run state represents an active session: running, waiting on a person (#BIT-126),
 * waiting on a child task's T3 session (#BIT-141), or paused by Bitig until a provider is
 * available again (#BIT-299).
 */
export function isActiveAgentRunState(state: AgentRunState): state is ActiveAgentRunState {
  return (ACTIVE_AGENT_RUN_STATES as readonly AgentRunState[]).includes(state);
}

export const T3_WORKSPACE_STRATEGIES = ["worktree", "root"] as const;
export type T3WorkspaceStrategy = (typeof T3_WORKSPACE_STRATEGIES)[number];
export const T3WorkspaceStrategySchema = z.enum(T3_WORKSPACE_STRATEGIES);

/** Permission and approval scope modes accepted by T3's `t3_thread_launch` `runtimeMode` (#BIT-166). */
export const T3_RUNTIME_MODES = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
] as const;
export type T3RuntimeMode = (typeof T3_RUNTIME_MODES)[number];
export const T3RuntimeModeSchema = z.enum(T3_RUNTIME_MODES);

/** Interaction modes accepted by T3's `t3_thread_launch` `interactionMode` (#BIT-270). */
export const T3_INTERACTION_MODES = ["default", "plan"] as const;
export type T3InteractionMode = (typeof T3_INTERACTION_MODES)[number];
export const T3InteractionModeSchema = z.enum(T3_INTERACTION_MODES);

/**
 * Only these project and thread orchestration tools may ever be called on a T3 host.
 *
 * Project changes are limited to registering an existing host folder as a T3 project
 * (`t3_project_create`, always with an explicit `workspaceRoot` and never with
 * `createWorkspaceRootIfMissing`) and unregistering it (`t3_project_delete`, which leaves the
 * folder on disk), both owner-only (#BIT-148). Bitig never edits or clones T3 projects and
 * never creates, moves or deletes files on the host.
 */
export const T3_ALLOWED_MCP_TOOLS = [
  "t3_project_list",
  "t3_project_create",
  "t3_project_delete",
  "orchestrator_capabilities",
  "t3_thread_list",
  "t3_thread_launch",
  "t3_thread_read",
  "t3_worktree_list",
  "t3_pending_request",
  "t3_thread_send",
  "t3_thread_interrupt",
  "t3_thread_organize",
  "t3_thread_configure",
] as const;

export type T3AllowedMcpTool = (typeof T3_ALLOWED_MCP_TOOLS)[number];

export const T3_EXPIRY_WARNING_DAYS = 5;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const T3_EXPIRY_WARNING_MS = T3_EXPIRY_WARNING_DAYS * MS_PER_DAY;
export const T3_PROMPT_COMMENTS_LIMIT = 5;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const T3_MODEL_OPTION_ID_MAX = 100;
const T3_MODEL_OPTION_VALUE_MAX = 100;
const T3_MODEL_OPTION_VALUES_MAX = 50;
const T3_MODEL_OPTIONS_MAX = 20;

/** One model option value from `orchestrator_capabilities` (e.g. an effort level, or a fast-mode flag). */
export const T3ModelOptionValueSchema = z.union([z.string().trim().min(1).max(T3_MODEL_OPTION_VALUE_MAX), z.boolean()]);
export type T3ModelOptionValue = z.output<typeof T3ModelOptionValueSchema>;

/** A model option a T3 provider offers, e.g. `{ id: "effort", values: ["low", "high"], default: "low" }`. */
export const T3ModelOptionSchema = z.strictObject({
  id: z.string().trim().min(1).max(T3_MODEL_OPTION_ID_MAX),
  values: z.array(T3ModelOptionValueSchema).max(T3_MODEL_OPTION_VALUES_MAX),
  default: T3ModelOptionValueSchema.exactOptional(),
});
export type T3ModelOption = z.output<typeof T3ModelOptionSchema>;

/** A chosen option value, in the `[{ id, value }]` shape T3 uses for `modelSelection.options`. */
export const T3ModelSelectionOptionSchema = z.strictObject({
  id: z.string().trim().min(1).max(T3_MODEL_OPTION_ID_MAX),
  value: T3ModelOptionValueSchema,
});
export type T3ModelSelectionOption = z.output<typeof T3ModelSelectionOptionSchema>;

export const T3ModelSelectionOptionsSchema = z.array(T3ModelSelectionOptionSchema).max(T3_MODEL_OPTIONS_MAX);

/** A provider instance, model and options for a T3 thread (`t3_thread_configure` `modelSelection`). */
export const T3ModelSelectionSchema = z.strictObject({
  providerInstanceId: z.string().trim().min(1).max(200),
  model: z.string().trim().min(1).max(200),
  options: T3ModelSelectionOptionsSchema.exactOptional(),
});
export type T3ModelSelection = z.output<typeof T3ModelSelectionSchema>;

export const T3_GIT_TEXT_MAX = 256;
export const T3_PR_URL_MAX = 2048;
export const T3_PR_COUNT_MAX = 100;
export const T3_SHORT_SHA_LENGTH = 7;
export const T3PullRequestUrlSchema = z.url({ protocol: /^https?$/ }).max(T3_PR_URL_MAX);
export const T3DiffStatSchema = z.strictObject({
  filesChanged: z.number().int().nonnegative(),
  insertions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});
export const T3GitCommitShaSchema = z.string().regex(/^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/);
export const T3GitMetadataSchema = z.strictObject({
  branch: z.string().trim().min(1).max(T3_GIT_TEXT_MAX).nullable().exactOptional(),
  headSha: T3GitCommitShaSchema.nullable().exactOptional(),
  /** Absolute path of the git worktree where the session is working (#BIT-190). */
  worktreePath: z.string().trim().min(1).max(1024).nullable().exactOptional(),
  /** Whether uncommitted tracked changes exist in the worktree (#BIT-190). */
  dirty: z.boolean().nullable().exactOptional(),
  /** Alias for `dirty`: whether uncommitted tracked changes exist in the worktree (#BIT-190). */
  uncommittedChanges: z.boolean().nullable().exactOptional(),
  /** Repo-relative file paths changed by the run (#BIT-190). */
  changedPaths: z.array(z.string().trim().min(1).max(1024)).max(500).nullable().exactOptional(),
  /** Tracked changes in the working tree or latest task commit; excludes untracked files. */
  diffStat: T3DiffStatSchema.nullable().exactOptional(),
  pullRequestUrls: z.array(T3PullRequestUrlSchema).max(T3_PR_COUNT_MAX).exactOptional(),
});
export type T3GitMetadata = z.output<typeof T3GitMetadataSchema>;
export const ReportT3GitMetadataInputSchema = z.strictObject({
  taskId: z.string().trim().min(1),
  runId: IdSchema.exactOptional(),
  threadId: z.string().trim().min(1).max(T3_GIT_TEXT_MAX).exactOptional(),
  metadata: T3GitMetadataSchema,
});
export type ReportT3GitMetadataInput = z.output<typeof ReportT3GitMetadataInputSchema>;

/** Records that an umbrella session merged a finished child task's branch into its integration branch (#BIT-190). */
export const ReportChildMergeInputSchema = z.strictObject({
  parentTaskId: z.string().trim().min(1),
  childTaskId: z.string().trim().min(1),
  mergedSha: T3GitCommitShaSchema,
});
export type ReportChildMergeInput = z.output<typeof ReportChildMergeInputSchema>;

const T3_ELAPSED_MS_MAX = Number.MAX_SAFE_INTEGER;

export const AgentRunUsageSchema = z.strictObject({
  /** Wall-clock milliseconds from the run's start to its completion, derived from T3 timestamps (#BIT-163). */
  elapsedMs: z.number().int().nonnegative().max(T3_ELAPSED_MS_MAX).exactOptional(),
});
export type AgentRunUsage = z.output<typeof AgentRunUsageSchema>;

/** Why a run left a provider during failover (#BIT-297). */
export const AGENT_RUN_FAILOVER_REASONS = ["usage_limit", "transient", "entity_not_found", "stale_session"] as const;
export type AgentRunFailoverReason = (typeof AGENT_RUN_FAILOVER_REASONS)[number];

/**
 * One provider a run has been on (#BIT-297). The last entry is the provider the run is on, or the one
 * Bitig is moving it to while the run is `limited`. Earlier entries are never picked again.
 */
export const AgentRunProviderVisitSchema = T3ModelSelectionSchema.extend({
  /** The run level the model was picked at. */
  levelKey: z.string().trim().min(1).max(64).exactOptional(),
  /** When the run started on this provider. */
  startedAt: TimestampSchema,
  /** Progress baseline: the run's head commit when the visit started or last made progress. */
  headSha: T3GitCommitShaSchema.exactOptional(),
  /** Progress baseline: the task's latest checkpoint time when the visit started or last made progress. */
  checkpointAt: TimestampSchema.exactOptional(),
  /** When the one same-provider retry after a temporary provider error was scheduled. */
  retriedAt: TimestampSchema.exactOptional(),
  /** When the run left this provider; absent on the current provider. */
  leftAt: TimestampSchema.exactOptional(),
  leftReason: z.enum(AGENT_RUN_FAILOVER_REASONS).exactOptional(),
  sessionId: z.string().trim().min(1).max(256).exactOptional(),
  supersededBySessionId: z.string().trim().min(1).max(256).exactOptional(),
  supersededAt: TimestampSchema.exactOptional(),
  /** True when the visit starts a new provider session because the resumed one failed at once (#BIT-336). */
  freshSession: z.literal(true).exactOptional(),
  /** True while Bitig holds an in-flight failover continuation lease (occupies a host slot until `resumeAt`). */
  leasing: z.literal(true).exactOptional(),
});
export type AgentRunProviderVisit = z.output<typeof AgentRunProviderVisitSchema>;

export const AgentRunFailoverSchema = z.strictObject({
  /**
   * While `limited`: when Bitig next acts on the run. That is a scheduled same-provider retry or a
   * continuation lease (#BIT-297), or the nearest provider reset (#BIT-299).
   */
  resumeAt: TimestampSchema.exactOptional(),
  /** How many times Bitig moved the run to another provider (#BIT-297). Omitted while 0. */
  failoverAttempt: z.number().int().positive().exactOptional(),
  /**
   * Failovers caused by temporary provider errors since the run last made progress (a new checkpoint
   * or commit). The loop guard stops at 3 (#BIT-297). Omitted while 0.
   */
  transientFailures: z.number().int().positive().exactOptional(),
  /** Every provider the run has been on, oldest first (#BIT-297). Omitted until the first failover step. */
  providerHistory: z.array(AgentRunProviderVisitSchema).min(1).exactOptional(),
});
export type AgentRunFailover = z.output<typeof AgentRunFailoverSchema>;

export const AgentRunSchema = z.strictObject({
  ...T3GitMetadataSchema.shape,
  ...AgentRunUsageSchema.shape,
  ...AgentRunFailoverSchema.shape,
  id: IdSchema,
  taskId: IdSchema,
  hostId: T3HostIdSchema.exactOptional(),
  t3ProjectId: z.string().trim().min(1).max(200),
  threadId: z.string().trim().min(1).max(256),
  link: z.string().trim().min(1).max(2048).exactOptional(),
  state: AgentRunStateSchema,
  pauseRequested: z.literal(true).exactOptional(),
  /** The approval the run asked for and is waiting on (#BIT-288). */
  awaitingApproval: PendingApprovalSchema.exactOptional(),
  model: z.string().trim().min(1).max(200).exactOptional(),
  /** The provider instance the thread runs on, when known (set at launch with a model, or on a switch). */
  providerInstanceId: z.string().trim().min(1).max(200).exactOptional(),
  /** Model options chosen on the last switch (#BIT-119) or resolved at launch (#BIT-186), e.g. the effort level. */
  modelOptions: T3ModelSelectionOptionsSchema.exactOptional(),
  /** Where the run's model selection came from (#BIT-186). */
  modelSource: z
    .enum([
      "explicit",
      "explicit_level",
      "profile_override",
      "profile_level",
      "role_default_level",
      "project_default_level",
      "default",
    ])
    .exactOptional(),
  /** The run level key that resolved the model selection, when resolved through a level (#BIT-186). */
  levelKey: z.string().trim().min(1).max(64).exactOptional(),
  /** Reason a higher-precedence run level rule was skipped at launch (#BIT-186). */
  skippedReason: z.string().trim().min(1).max(500).exactOptional(),
  workspaceStrategy: T3WorkspaceStrategySchema.exactOptional(),
  /** On a child task's run: the umbrella task whose session started it (#BIT-141). */
  parentTaskId: IdSchema.exactOptional(),
  /** On an umbrella task's run: the child task it waits on while `waiting_subagent` (#BIT-141). */
  waitingForTaskId: IdSchema.exactOptional(),
  /** Hierarchy semantics active when this run was launched (`legacy` vs `explicit`, #BIT-195). */
  hierarchyMode: HierarchyModeSchema.exactOptional(),
  startedBy: TaskActorSchema.exactOptional(),
  /** The role template the task ran with (#BIT-231); omitted when the task had no role. */
  roleId: IdSchema.exactOptional(),
  /** Template version the role content came from when the run started (#BIT-231). */
  roleTemplateVersion: z.int().positive().exactOptional(),
  /** Template version the organisation's role overrides were made against (#BIT-231). */
  roleForkedFromVersion: z.int().positive().exactOptional(),
  startedAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export type AgentRun = z.output<typeof AgentRunSchema>;

export const T3RemoteProjectSchema = z.strictObject({
  id: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(500),
  workspaceRoot: z.string().trim().max(1024).exactOptional(),
  displayName: z.string().trim().max(500).exactOptional(),
});

export type T3RemoteProject = z.output<typeof T3RemoteProjectSchema>;

export const T3ProjectMappingSchema = z.strictObject({
  projectId: IdSchema,
  hostId: T3HostIdSchema.exactOptional(),
  t3ProjectId: z.string().trim().min(1).max(200),
  t3ProjectTitle: z.string().trim().min(1).max(500),
  workspaceRoot: HostFolderPathSchema.exactOptional(),
  updatedAt: TimestampSchema,
});

export type T3ProjectMapping = z.output<typeof T3ProjectMappingSchema>;

export const UpsertT3ProjectMappingInputSchema = z.strictObject({
  hostId: T3HostIdSchema.exactOptional(),
  t3ProjectId: z.string().trim().min(1).max(200),
  t3ProjectTitle: z.string().trim().min(1).max(500),
  workspaceRoot: HostFolderPathSchema.exactOptional(),
});

export type UpsertT3ProjectMappingInput = z.input<typeof UpsertT3ProjectMappingInputSchema>;

export const T3ConnectionStatusSchema = z.strictObject({
  connected: z.boolean(),
  id: T3HostIdSchema.exactOptional(),
  label: T3HostLabelSchema.exactOptional(),
  kind: T3HostKindSchema.exactOptional(),
  projectsRoot: HostFolderPathSchema.exactOptional(),
  mcpUrl: z.string().exactOptional(),
  issuer: z.string().exactOptional(),
  scope: z.string().exactOptional(),
  connectedAt: TimestampSchema.exactOptional(),
  expiresAt: TimestampSchema.exactOptional(),
  expiresInDays: z.number().exactOptional(),
  expiringSoon: z.boolean().exactOptional(),
  expired: z.boolean().exactOptional(),
});

export type T3ConnectionStatus = z.output<typeof T3ConnectionStatusSchema>;

export const T3HostConnectionStatusSchema = z.strictObject({
  id: T3HostIdSchema,
  label: T3HostLabelSchema.exactOptional(),
  kind: T3HostKindSchema,
  projectsRoot: HostFolderPathSchema,
  connected: z.literal(true),
  mcpUrl: z.string(),
  issuer: z.string(),
  scope: z.string().exactOptional(),
  connectedAt: TimestampSchema,
  expiresAt: TimestampSchema,
  expiresInDays: z.number(),
  expiringSoon: z.boolean(),
  expired: z.boolean(),
});

export type T3HostConnectionStatus = z.output<typeof T3HostConnectionStatusSchema>;

export const UpdateT3HostInputSchema = z.strictObject({
  label: z.string().trim().min(1).max(T3_HOST_LABEL_MAX).nullable().exactOptional(),
  kind: T3HostKindSchema.exactOptional(),
  projectsRoot: HostFolderPathSchema.exactOptional(),
});

export type UpdateT3HostInput = z.input<typeof UpdateT3HostInputSchema>;

export const T3StartOAuthInputSchema = z.strictObject({
  mcpUrl: z.string().trim().min(1).max(512),
  hostId: T3HostIdSchema.exactOptional(),
  label: T3HostLabelSchema.exactOptional(),
  kind: T3HostKindSchema.exactOptional(),
  projectsRoot: HostFolderPathSchema.exactOptional(),
});

export type T3StartOAuthInput = z.input<typeof T3StartOAuthInputSchema>;

export const T3ModelCapabilitySchema = z.strictObject({
  providerInstanceId: z.string().trim().min(1).max(200),
  driverKind: z.string().trim().min(1).max(100).exactOptional(),
  displayName: z.string().trim().min(1).max(200).exactOptional(),
  model: z.string().trim().min(1).max(200),
  label: z.string().trim().min(1).max(200).exactOptional(),
  options: z.array(T3ModelOptionSchema).max(T3_MODEL_OPTIONS_MAX).exactOptional(),
});

export type T3ModelCapability = z.output<typeof T3ModelCapabilitySchema>;

export const T3PendingQuestionOptionSchema = z.strictObject({
  label: z.string().trim().min(1).max(500),
  description: z.string().trim().max(1000).exactOptional(),
});

export const T3PendingQuestionItemSchema = z.strictObject({
  id: z.string().trim().min(1).max(200),
  header: z.string().trim().max(200).exactOptional(),
  question: z.string().trim().min(1).max(4000),
  options: z.array(T3PendingQuestionOptionSchema).exactOptional(),
  multiSelect: z.boolean().exactOptional(),
  allowCustomAnswer: z.boolean().exactOptional(),
  required: z.boolean().exactOptional(),
});

export const T3PendingQuestionSchema = T3PendingQuestionItemSchema;
export type T3PendingQuestion = z.output<typeof T3PendingQuestionItemSchema>;
export type TaskActor = z.output<typeof TaskActorSchema>;

/** Prefix T3 gives synthetic PR-watch entries in `pendingBackgroundTasks` (#BIT-280). */
export const T3_PULL_REQUEST_WATCH_TASK_PREFIX = "pull-request-watch:";

/** Whether a `pendingBackgroundTasks` entry ID is a synthetic T3 pull-request watch (#BIT-280). */
export function isPullRequestWatchBackgroundTaskId(taskId: string): boolean {
  return taskId.startsWith(T3_PULL_REQUEST_WATCH_TASK_PREFIX);
}

/** A background task still running on a T3 thread (`pendingBackgroundTasks`, #BIT-280). */
export interface T3PendingBackgroundTask {
  readonly taskId: string;
  readonly kind?: string | undefined;
  readonly description?: string | undefined;
  readonly awaited?: boolean | undefined;
}

export interface T3ThreadSummary {
  readonly status?: string | undefined;
  readonly pendingRequestCount?: number | undefined;
  readonly activeRunId?: string | null | undefined;
  readonly itemCount?: number | undefined;
  readonly pendingBackgroundTasks?: readonly T3PendingBackgroundTask[] | undefined;
}

export interface T3RunSummary {
  readonly status?: string | undefined;
  readonly state?: string | undefined;
  /** ISO timestamp the run started, when T3 reports it (#BIT-163). */
  readonly startedAt?: string | undefined;
  /** ISO timestamp the run completed; absent while the run is still in progress (#BIT-163). */
  readonly completedAt?: string | undefined;
}

/** Timing captured from a completed T3 run, persisted on `agent_runs` (#BIT-163). */
export interface T3RunUsageReadout {
  readonly elapsedMs?: number | undefined;
}

/** Max length of a thread stop/failure reason summary extracted from T3 (#BIT-132). */
export const T3_STOP_REASON_MAX = 500;

export interface T3TaskRunLiveResponse {
  /** Persisted Git/PR metadata is included on `run`, including when the host is offline. */
  readonly run: AgentRun | null;
  /** Updated task when the live check or response mutated task state such as `needsHuman` (#BIT-255). */
  readonly task?: Task | undefined;
  readonly pendingRequestId?: string | undefined;
  readonly pendingQuestions: T3PendingQuestion[];
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  readonly stopReason?: string | undefined;
  /**
   * When a run ended `failed` or the task has `needsHuman` set and a higher level exists in the
   * organisation's ordered run levels, offers "Retry on the next level up" to a person (#BIT-187).
   */
  readonly nextLevelUp?:
    | {
        readonly key: string;
        readonly label: string;
        readonly description: string;
        readonly order: number;
        readonly selection?: T3ModelSelection | undefined;
      }
    | undefined;
  /**
   * Confirmed models on the run's host at the same level or above, offered in the "Continue on …"
   * picker when a run is paused or stopped (#BIT-301).
   */
  readonly continueOptions?: readonly T3ContinueModelOption[] | undefined;
}

/** Response from `POST /api/tasks/:id/t3-run/resume` ("Resume now", #BIT-301). */
export interface T3ResumeRunResponse extends T3TaskRunLiveResponse {
  readonly resumed: boolean;
  readonly message?: string | undefined;
}

/** Response from `GET /api/t3/provider-health` (#BIT-301). */
export interface T3ProviderHealthResponse {
  readonly entries: readonly ProviderHealthEntry[];
}

/** Request body for `POST /api/tasks/:id/t3-run/continue` ("Continue on …", #BIT-301). */
export const ContinueT3RunInputSchema = z.strictObject({
  selection: T3ModelSelectionSchema,
});
export type ContinueT3RunInput = z.input<typeof ContinueT3RunInputSchema>;

/**
 * Thread statuses the live "Working now" view asks `t3_thread_list` for (#BIT-218). Filtering on
 * the host keeps quiet active threads from falling off a newest-first page.
 */
export const T3_ACTIVE_THREAD_STATUSES = ["running", "starting", "preparing", "queued", "waiting"] as const;

export interface T3ThreadListItem {
  readonly threadId: string;
  readonly projectId?: string | undefined;
  readonly title?: string | undefined;
  readonly link?: string | undefined;
  readonly status?: string | undefined;
  /** T3 may omit this from list items; read the thread before trusting an absent value (#BIT-218). */
  readonly pendingRequestCount?: number | undefined;
  /** T3 may omit this from list items; read the thread before trusting an absent value (#BIT-218). */
  readonly activeRunId?: string | null | undefined;
  /** Non-PR-watch background tasks still running on the thread; T3 may omit this from list items (#BIT-280). */
  readonly pendingBackgroundTasks?: readonly T3PendingBackgroundTask[] | undefined;
  /** The thread's most recent run ID, when T3 reports it in the list (#BIT-218). */
  readonly latestRunId?: string | null | undefined;
  readonly settled?: boolean | undefined;
  readonly model?: string | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly gitMetadata?: T3GitMetadata | undefined;
}

export interface T3ProjectActiveSession {
  readonly threadId: string;
  readonly projectId: string;
  readonly hostId?: string | undefined;
  readonly t3ProjectId: string;
  readonly state: ActiveAgentRunState;
  readonly taskId?: string | undefined;
  readonly title?: string | undefined;
  readonly link?: string | undefined;
  readonly model?: string | undefined;
  readonly updatedAt?: string | undefined;
  /** The child task this session waits on while `waiting_subagent` (#BIT-141). */
  readonly waitingForTaskId?: string | undefined;
  /**
   * True when the session's host could not be reached on the last read, so the session is the
   * last known state and may be out of date (#BIT-218).
   */
  readonly stale?: boolean | undefined;
}

/** The active T3 session that already runs in a project's root checkout (#BIT-134). */
export interface T3WorkspaceBusySession {
  readonly threadId: string;
  readonly state: ActiveAgentRunState;
  readonly taskId?: string | undefined;
  readonly taskCode?: string | undefined;
  readonly title?: string | undefined;
  readonly link?: string | undefined;
}

/**
 * Refuses a T3 launch in the project root (`workspaceStrategy: "root"`) while another active
 * session already runs there: two agents editing one checkout overwrite each other's changes.
 */
export class T3WorkspaceBusyError extends BitigError {
  readonly session: T3WorkspaceBusySession;

  constructor(session: T3WorkspaceBusySession, options?: ErrorOptions) {
    const label = session.taskCode ?? session.title ?? session.threadId;
    super(
      ERROR_CODES.workspaceBusy,
      `Another T3 session (${label}) is ${session.state.replaceAll("_", " ")} in this project's root checkout. ` +
        "Start this task in an isolated git worktree, or wait until that session finishes.",
      options,
    );
    this.name = "T3WorkspaceBusyError";
    this.session = session;
  }
}

/** A connected T3 host that could not be read during a live runs poll (#BIT-218). */
export interface T3RunsLiveHostError {
  readonly hostId: string;
  readonly message: string;
}

export interface T3RunsLiveResponse {
  readonly runs: AgentRun[];
  readonly activeSessions?: T3ProjectActiveSession[] | undefined;
  readonly umbrellaChildren?: AgentRunChild[] | undefined;
  /** Hosts that failed this poll; their sessions are last known values marked `stale` (#BIT-218). */
  readonly hostErrors?: T3RunsLiveHostError[] | undefined;
}

export const T3PendingQuestionRequestSchema = z.strictObject({
  requestId: z.string().trim().min(1).max(256),
  questions: z.array(T3PendingQuestionItemSchema),
});

export type T3PendingQuestionRequest = z.output<typeof T3PendingQuestionRequestSchema>;

export const AgentRunLiveStatusSchema = z.strictObject({
  run: AgentRunSchema.nullable(),
  liveState: AgentRunStateSchema.exactOptional(),
  threadStatus: z.string().exactOptional(),
  pendingQuestions: z.array(T3PendingQuestionRequestSchema).exactOptional(),
  hasPendingApproval: z.boolean().exactOptional(),
  lastAssistantMessage: z.string().exactOptional(),
  error: z.string().exactOptional(),
});

export type AgentRunLiveStatus = z.output<typeof AgentRunLiveStatusSchema>;

export const StartT3RunInputSchema = z.strictObject({
  model: z.string().trim().min(1).max(200).exactOptional(),
  providerInstanceId: z.string().trim().min(1).max(200).exactOptional(),
  worktree: z.boolean().default(true),
});

export type StartT3RunInput = z.input<typeof StartT3RunInputSchema>;

export const StartT3ThreadInputSchema = z.strictObject({
  workspaceStrategy: T3WorkspaceStrategySchema.exactOptional(),
  providerInstanceId: z.string().trim().min(1).max(200).exactOptional(),
  model: z.string().trim().min(1).max(200).exactOptional(),
  options: T3ModelSelectionOptionsSchema.exactOptional(),
  modelOptions: T3ModelSelectionOptionsSchema.exactOptional(),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
  level: z.string().trim().min(1).max(64).exactOptional(),
  runtimeMode: T3RuntimeModeSchema.exactOptional(),
});

export type StartT3ThreadInput = z.input<typeof StartT3ThreadInputSchema>;

export interface ParsedT3RunCommand {
  readonly workspaceStrategy?: T3WorkspaceStrategy | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly level?: string | undefined;
  readonly runtimeMode?: T3RuntimeMode | undefined;
  readonly note?: string | undefined;
}

const T3_RUN_COMMAND_MAX_FIELD = 200;

/**
 * Parses an explicit `/t3 run` human comment command (#BIT-166), e.g.:
 * - `/t3 run`
 * - `/t3 run model=claude-opus-4-7 worktree`
 * - `/t3 run level=cheap worktree`
 * - `/t3 run model=prov-claude::claude-opus-4-7 root scope=approval-required`
 * - `/t3 run provider=prov-codex model=gpt-6-sol mode=auto-accept-edits`
 *
 * Only matches when the comment's first non-empty line starts with `/t3 run`. Returns `null`
 * for ordinary comments or when any token on the `/t3 run` line is unrecognized or invalid.
 */
export function parseT3RunCommentCommand(body: string): ParsedT3RunCommand | null {
  const trimmed = body.trim();
  if (!trimmed) return null;

  const lines = trimmed.split(/\r?\n/u);
  const firstLine = (lines[0] ?? "").trim();
  const match = /^\/t3\s+run(?:\s+(.*))?$/iu.exec(firstLine);
  if (!match) return null;

  const rawArgs = (match[1] ?? "").trim();
  const tokens = rawArgs.length > 0 ? rawArgs.split(/\s+/u) : [];

  let workspaceStrategy: T3WorkspaceStrategy | undefined;
  let providerInstanceId: string | undefined;
  let model: string | undefined;
  let level: string | undefined;
  let runtimeMode: T3RuntimeMode | undefined;

  for (const rawToken of tokens) {
    const token = rawToken.replace(/^--/u, "");
    if (!token) return null;

    const eqIndex = token.indexOf("=");
    if (eqIndex >= 0) {
      const key = token.slice(0, eqIndex).trim().toLowerCase();
      const val = token.slice(eqIndex + 1).trim();
      if (!key || !val) return null;

      if (key === "workspace" || key === "workspacestrategy") {
        const parsedWs = T3WorkspaceStrategySchema.safeParse(val.toLowerCase());
        if (!parsedWs.success) return null;
        if (workspaceStrategy && workspaceStrategy !== parsedWs.data) return null;
        workspaceStrategy = parsedWs.data;
        continue;
      }

      if (key === "model") {
        if (val.length > T3_RUN_COMMAND_MAX_FIELD * 2 + 2) return null;
        if (val.includes("::")) {
          const parts = val.split("::");
          if (parts.length !== 2) return null;
          const prov = (parts[0] ?? "").trim();
          const mod = (parts[1] ?? "").trim();
          if (!prov || !mod || prov.length > T3_RUN_COMMAND_MAX_FIELD || mod.length > T3_RUN_COMMAND_MAX_FIELD) {
            return null;
          }
          if (providerInstanceId && providerInstanceId !== prov) return null;
          if (model && model !== mod) return null;
          providerInstanceId = prov;
          model = mod;
        } else {
          if (val.length > T3_RUN_COMMAND_MAX_FIELD) return null;
          if (model && model !== val) return null;
          model = val;
        }
        continue;
      }

      if (key === "provider" || key === "providerinstanceid") {
        if (val.length > T3_RUN_COMMAND_MAX_FIELD) return null;
        if (providerInstanceId && providerInstanceId !== val) return null;
        providerInstanceId = val;
        continue;
      }

      if (key === "level") {
        const lowerVal = val.toLowerCase();
        if (lowerVal.length > 64) return null;
        if (level && level !== lowerVal) return null;
        level = lowerVal;
        continue;
      }

      if (key === "scope" || key === "mode" || key === "runtimemode" || key === "permissions") {
        const parsedMode = T3RuntimeModeSchema.safeParse(val.toLowerCase());
        if (!parsedMode.success) return null;
        if (runtimeMode && runtimeMode !== parsedMode.data) return null;
        runtimeMode = parsedMode.data;
        continue;
      }

      return null;
    }

    const lower = token.toLowerCase();
    const parsedWs = T3WorkspaceStrategySchema.safeParse(lower);
    if (parsedWs.success) {
      if (workspaceStrategy && workspaceStrategy !== parsedWs.data) return null;
      workspaceStrategy = parsedWs.data;
      continue;
    }

    const parsedMode = T3RuntimeModeSchema.safeParse(lower);
    if (parsedMode.success) {
      if (runtimeMode && runtimeMode !== parsedMode.data) return null;
      runtimeMode = parsedMode.data;
      continue;
    }

    return null;
  }

  const note = lines.slice(1).join("\n").trim();
  return {
    ...(workspaceStrategy ? { workspaceStrategy } : {}),
    ...(providerInstanceId ? { providerInstanceId } : {}),
    ...(model ? { model } : {}),
    ...(level ? { level } : {}),
    ...(runtimeMode ? { runtimeMode } : {}),
    ...(note ? { note } : {}),
  };
}

export const SendT3MessageInputSchema = z.strictObject({
  message: z.string().trim().min(1).max(20_000),
  mode: z.enum(["auto", "queue", "steer", "restart"]).default("auto"),
});

export type SendT3MessageInput = z.input<typeof SendT3MessageInputSchema>;

/**
 * A person's reply to a waiting T3 thread (#BIT-119, #BIT-165): saved as a Bitig comment and sent
 * to the thread. With `modelSelection`, the thread switches to that model first; with `freshSession`,
 * the previous thread is settled and a fresh checkpoint-seeded T3 thread is launched instead.
 */
export const ReplyToT3RunInputSchema = z.strictObject({
  body: CommentBodySchema,
  author: CommentAuthorSchema.exactOptional(),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
  freshSession: z.boolean().exactOptional(),
});

export type ReplyToT3RunInput = z.input<typeof ReplyToT3RunInputSchema>;

/** Longest prompt or follow-up a person can send to a project-level T3 thread (#BIT-127). */
export const PROJECT_T3_PROMPT_MAX = 20_000;
/** Longest title Bitig gives a project-level T3 thread, taken from the prompt's first line. */
export const PROJECT_T3_THREAD_TITLE_MAX = 120;
/** Longest distilled summary kept on a project-level T3 thread (#BIT-276). */
export const PROJECT_T3_DISTILL_SUMMARY_MAX = 2_000;
/** Project threads are usually environment checks, so they run in the project root by default. */
export const DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY: T3WorkspaceStrategy = "root";

/** Mode of a project-level T3 thread: read-only planning partner vs coding/environment work (#BIT-270). */
export const PROJECT_T3_THREAD_MODES = ["planning", "work"] as const;
export type ProjectT3ThreadMode = (typeof PROJECT_T3_THREAD_MODES)[number];
export const ProjectT3ThreadModeSchema = z.enum(PROJECT_T3_THREAD_MODES);
export const DEFAULT_PROJECT_T3_THREAD_MODE: ProjectT3ThreadMode = "work";

/** How a conversation's title was set: automatically by Bitig or renamed manually (#BIT-273). */
export const PROJECT_T3_THREAD_TITLE_SOURCES = ["auto", "manual"] as const;
export type ProjectT3ThreadTitleSource = (typeof PROJECT_T3_THREAD_TITLE_SOURCES)[number];
export const ProjectT3ThreadTitleSourceSchema = z.enum(PROJECT_T3_THREAD_TITLE_SOURCES);
export const DEFAULT_PROJECT_T3_THREAD_TITLE_SOURCE: ProjectT3ThreadTitleSource = "auto";
export const PROJECT_T3_SHORT_TITLE_MAX_WORDS = 6;
export const PROJECT_T3_SHORT_TITLE_MAX_CHARS = 60;

/** A T3 thread Bitig started for a project without a task (#BIT-127). */
export const ProjectT3ThreadSchema = z.strictObject({
  id: IdSchema,
  /** Absent for a conversation without a project, which runs in the ideas workspace (#BIT-277). */
  projectId: IdSchema.exactOptional(),
  hostId: T3HostIdSchema.exactOptional(),
  t3ProjectId: z.string().trim().min(1).max(200),
  threadId: z.string().trim().min(1).max(256),
  title: z.string().trim().min(1).max(PROJECT_T3_THREAD_TITLE_MAX),
  titleSource: ProjectT3ThreadTitleSourceSchema.exactOptional(),
  link: z.string().trim().min(1).max(2048).exactOptional(),
  state: AgentRunStateSchema,
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  stopReason: z.string().trim().min(1).max(T3_STOP_REASON_MAX).exactOptional(),
  model: z.string().trim().min(1).max(200).exactOptional(),
  providerInstanceId: z.string().trim().min(1).max(200).exactOptional(),
  modelOptions: T3ModelSelectionOptionsSchema.exactOptional(),
  workspaceStrategy: T3WorkspaceStrategySchema,
  mode: ProjectT3ThreadModeSchema.exactOptional(),
  startedBy: TaskActorSchema.exactOptional(),
  pinnedAt: TimestampSchema.exactOptional(),
  archivedAt: TimestampSchema.exactOptional(),
  /** Short summary of decisions, open questions and ideas, set by Distill (#BIT-276). */
  distillSummary: z.string().trim().min(1).max(PROJECT_T3_DISTILL_SUMMARY_MAX).exactOptional(),
  distilledAt: TimestampSchema.exactOptional(),
  /** Set while a Distill follow-up waits for the agent's reply (#BIT-276). */
  distillRequestedAt: TimestampSchema.exactOptional(),
  /** Archive the conversation once its pending Distill reply arrives (#BIT-276). */
  distillArchiveRequested: z.boolean().exactOptional(),
  /** The project drafted from a conversation without one, waiting for a person to confirm it (#BIT-277). */
  projectProposal: ProjectProposalSchema.exactOptional(),
  /** Set while a project draft request waits for the agent's reply (#BIT-277). */
  proposalRequestedAt: TimestampSchema.exactOptional(),
  startedAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export type ProjectT3Thread = z.output<typeof ProjectT3ThreadSchema>;

export interface ProjectT3ThreadsResponse {
  readonly threads: ProjectT3Thread[];
}

/** Starts a project-level T3 thread with a person's prompt (#BIT-127, #BIT-270). */
export const StartProjectT3ThreadInputSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(PROJECT_T3_PROMPT_MAX),
  mode: ProjectT3ThreadModeSchema.exactOptional(),
  workspaceStrategy: T3WorkspaceStrategySchema.exactOptional(),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
});

export type StartProjectT3ThreadInput = z.input<typeof StartProjectT3ThreadInputSchema>;

/** The T3 project that conversations without a Bitig project run in (#BIT-277). */
export const T3IdeasWorkspaceSchema = z.strictObject({
  hostId: T3HostIdSchema,
  t3ProjectId: z.string().trim().min(1).max(200),
  t3ProjectTitle: z.string().trim().min(1).max(200),
  updatedAt: TimestampSchema,
});

export type T3IdeasWorkspace = z.output<typeof T3IdeasWorkspaceSchema>;

export const UpsertT3IdeasWorkspaceInputSchema = T3IdeasWorkspaceSchema.omit({ updatedAt: true });

export type UpsertT3IdeasWorkspaceInput = z.input<typeof UpsertT3IdeasWorkspaceInputSchema>;

/** Starts a conversation without a project; it is always a planning conversation (#BIT-277). */
export const StartIdeaT3ThreadInputSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(PROJECT_T3_PROMPT_MAX),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
});

export type StartIdeaT3ThreadInput = z.input<typeof StartIdeaT3ThreadInputSchema>;

export interface IdeaT3ThreadsResponse {
  readonly threads: ProjectT3Thread[];
  /** Projects that have at least one conversation, including projects without a T3 mapping. */
  readonly projectIds: string[];
}

/** Renames, pins/unpins, or archives/unarchives a project conversation (#BIT-273). */
export const UpdateProjectT3ThreadInputSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(PROJECT_T3_THREAD_TITLE_MAX).exactOptional(),
    pinned: z.boolean().exactOptional(),
    archived: z.boolean().exactOptional(),
  })
  .refine(
    (input) => input.title !== undefined || input.pinned !== undefined || input.archived !== undefined,
    { message: "Provide at least one of title, pinned, or archived" },
  );

export type UpdateProjectT3ThreadInput = z.input<typeof UpdateProjectT3ThreadInputSchema>;

/** Distills a conversation into a summary, decision notes and draft tasks (#BIT-276). */
export const DistillProjectT3ThreadInputSchema = z.strictObject({
  archive: z.boolean().exactOptional(),
});

export type DistillProjectT3ThreadInput = z.input<typeof DistillProjectT3ThreadInputSchema>;

/** A follow-up to a project-level T3 thread; with `modelSelection`, the thread switches model first. */
export const SendProjectT3MessageInputSchema = z.strictObject({
  body: z.string().trim().min(1).max(PROJECT_T3_PROMPT_MAX),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
});

export type SendProjectT3MessageInput = z.input<typeof SendProjectT3MessageInputSchema>;

const ELLIPSIS = "\u2026";

/** The thread title: the prompt's first non-empty line, cut to `PROJECT_T3_THREAD_TITLE_MAX`. */
export function buildProjectT3ThreadTitle(prompt: string): string {
  const firstLine =
    prompt
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";
  const line = firstLine || "Project message";
  return line.length <= PROJECT_T3_THREAD_TITLE_MAX
    ? line
    : `${line.slice(0, PROJECT_T3_THREAD_TITLE_MAX - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}

/** A label for the project in prompts, e.g. `"Bitig" (BIT)`. */
export function formatProjectT3Label(project: { readonly name: string; readonly key?: string | undefined }): string {
  return project.key ? `"${project.name}" (${project.key})` : `"${project.name}"`;
}

const PROJECT_PLANNING_INSTRUCTIONS =
  "Answer as a planning partner: read the code and docs freely, never edit files or run destructive commands, " +
  "and use Bitig MCP to read tasks (`list_tasks`, `get_task`, `list_comments`) and to draft tasks with `add_task` " +
  "(drafted tasks stay pending approval — do not start, complete, or delete tasks).";

/** Tells a planning agent which conversation its drafts belong to (#BIT-275). */
function planningConversationLine(conversationId: string): string {
  return `This Bitig conversation id is ${conversationId}. Pass it as \`sourceThreadId\` every time you call \`add_task\`, so the drafts appear in this conversation for review.`;
}

export const PROJECT_T3_CONTEXT_OPEN_TAG = "<bitig-project-context>";
export const PROJECT_T3_CONTEXT_CLOSE_TAG = "</bitig-project-context>";
/** Default character cap (~3.6k chars) for injected planning context (#BIT-271). */
export const PROJECT_T3_CONTEXT_MAX_CHARS = 3_600;

/** One entry from the project knowledge base (agent-team work / conversation distillation, #BIT-271). */
export interface ProjectPlanningKnowledgeEntry {
  readonly id?: string | undefined;
  readonly title?: string | undefined;
  readonly content: string;
  readonly updatedAt?: string | undefined;
}

/** One recent decision or comment on a recently updated task in the project (#BIT-271). */
export interface ProjectPlanningRecentNote {
  readonly kind: "decision" | "comment";
  readonly taskCode: string;
  readonly taskTitle?: string | undefined;
  readonly author?: string | undefined;
  readonly text: string;
  readonly timestamp: string;
}

export interface BuildProjectT3PlanningContextInput {
  readonly project: Pick<Project, "id" | "name" | "description" | "key" | "resources">;
  readonly tasks: readonly Task[];
  /** Optional full project/task lists so cross-project `dependsOn` blockers resolve to ticket codes. */
  readonly allProjects?: readonly Project[] | undefined;
  readonly allTasks?: readonly Task[] | undefined;
  readonly recentNotes?: readonly ProjectPlanningRecentNote[] | undefined;
  readonly totalRecentNotesCount?: number | undefined;
  readonly knowledgeEntries?: readonly ProjectPlanningKnowledgeEntry[] | undefined;
  readonly totalKnowledgeCount?: number | undefined;
  readonly maxChars?: number | undefined;
}

const CONTEXT_TAG_SANITIZE_PATTERN = /<(\/?bitig-project-context)>/gi;

function sanitizePlanningContextText(text: string): string {
  return text.replace(CONTEXT_TAG_SANITIZE_PATTERN, "&lt;$1&gt;");
}

function compactSingleLine(text: string): string {
  return sanitizePlanningContextText(text).replace(/\s+/g, " ").trim();
}

function clipPlanningText(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars <= ELLIPSIS.length) return ELLIPSIS.slice(0, maxChars);
  return `${text.slice(0, maxChars - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}

interface PlanningContextTierLimits {
  readonly descChars: number;
  readonly resourceCap: number;
  readonly knowledgeCap: number;
  readonly taskCap: number;
  readonly noteCap: number;
  readonly titleChars: number;
  readonly snippetChars: number;
}

const PLANNING_CONTEXT_TIERS: readonly PlanningContextTierLimits[] = [
  { descChars: 500, resourceCap: 6, knowledgeCap: 5, taskCap: 5, noteCap: 5, titleChars: 90, snippetChars: 160 },
  { descChars: 340, resourceCap: 4, knowledgeCap: 3, taskCap: 4, noteCap: 3, titleChars: 75, snippetChars: 120 },
  { descChars: 200, resourceCap: 3, knowledgeCap: 2, taskCap: 3, noteCap: 2, titleChars: 60, snippetChars: 90 },
  { descChars: 110, resourceCap: 2, knowledgeCap: 1, taskCap: 2, noteCap: 1, titleChars: 45, snippetChars: 60 },
];

const PLANNING_CONTEXT_MCP_FOOTER =
  "Use Bitig MCP (`list_tasks`, `get_task`, `list_comments`) for full details or items omitted above.";

/**
 * Builds a bounded (~3–4k chars) Markdown snapshot of a project's metadata, resources, optional
 * knowledge-base entries, open task buckets (`in_progress`, `todo`, `blocked`, `pending_approval`),
 * and latest decisions/comments on recently updated tasks (#BIT-271).
 */
export function buildProjectT3PlanningContext(input: BuildProjectT3PlanningContextInput): string {
  const maxChars = Math.max(200, input.maxChars ?? PROJECT_T3_CONTEXT_MAX_CHARS);
  const fullProjectStub: Project = {
    id: input.project.id,
    name: input.project.name,
    description: input.project.description,
    kind: "hobby",
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:00.000Z",
    ...(input.project.key !== undefined ? { key: input.project.key } : {}),
    ...(input.project.resources !== undefined ? { resources: input.project.resources } : {}),
  };
  const projectsForCodes = input.allProjects?.some((p) => p.id === input.project.id)
    ? input.allProjects
    : [...(input.allProjects ?? []), fullProjectStub];
  const codedAll = withTaskCodes(input.allTasks ?? input.tasks, projectsForCodes);
  const byId = new Map<string, TaskWithCode>(codedAll.map((task) => [task.id, task]));

  const openTasks = codedAll.filter(
    (task) =>
      task.projectId === input.project.id &&
      (task.status === "todo" || task.status === "in_progress") &&
      !isPendingFeedbackTask(task),
  );

  const blockersByTaskId = new Map<string, readonly string[]>();
  for (const task of openTasks) {
    const codes = blockingTasks(task, byId).map((blocker) => blocker.code ?? blocker.id);
    blockersByTaskId.set(task.id, codes);
  }
  const isBlockedTask = (task: TaskWithCode): boolean =>
    (blockersByTaskId.get(task.id)?.length ?? 0) > 0 || task.needsHuman !== undefined;

  const inProgress = openTasks
    .filter((task) => task.status === "in_progress")
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || compareTasks(left, right));
  const todo = openTasks
    .filter((task) => task.status === "todo" && task.pendingApproval !== true && !isBlockedTask(task))
    .sort(compareTasks);
  const blocked = openTasks
    .filter((task) => task.pendingApproval !== true && isBlockedTask(task))
    .sort(compareTasks);
  const pendingApproval = openTasks
    .filter((task) => task.pendingApproval === true)
    .sort(compareTasks);

  const resources = input.project.resources ?? [];
  const knowledgeEntries = input.knowledgeEntries ?? [];
  const totalKnowledgeCount = Math.max(knowledgeEntries.length, input.totalKnowledgeCount ?? knowledgeEntries.length);
  const recentNotes = input.recentNotes ?? [];
  const totalNotesCount = Math.max(recentNotes.length, input.totalRecentNotesCount ?? recentNotes.length);

  const headerLine = input.project.key
    ? `## Project context: "${compactSingleLine(input.project.name)}" (key: ${compactSingleLine(input.project.key)})`
    : `## Project context: "${compactSingleLine(input.project.name)}"`;
  const normalizedDescription = sanitizePlanningContextText(input.project.description)
    .trim()
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");

  const renderTier = (limits: PlanningContextTierLimits): string => {
    const sections: string[] = [];
    const introLines = [headerLine];
    if (normalizedDescription.length > 0) {
      introLines.push(clipPlanningText(normalizedDescription, limits.descChars));
    }
    sections.push(introLines.join("\n"));

    if (resources.length > 0) {
      const shown = resources.slice(0, limits.resourceCap);
      const lines = ["### Resources"];
      for (const res of shown) {
        lines.push(`- [${res.type}] ${clipPlanningText(compactSingleLine(res.label), 50)}: ${sanitizePlanningContextText(res.url)}`);
      }
      const omitted = resources.length - shown.length;
      if (omitted > 0) {
        lines.push(`- ${ELLIPSIS} ${String(omitted)} more`);
      }
      sections.push(lines.join("\n"));
    }

    if (knowledgeEntries.length > 0) {
      const shown = knowledgeEntries.slice(0, limits.knowledgeCap);
      const lines = ["### Knowledge base"];
      for (const entry of shown) {
        const titlePrefix = entry.title ? `${clipPlanningText(compactSingleLine(entry.title), 50)}: ` : "";
        lines.push(`- ${titlePrefix}${clipPlanningText(compactSingleLine(entry.content), limits.snippetChars)}`);
      }
      const omitted = totalKnowledgeCount - shown.length;
      if (omitted > 0) {
        lines.push(`- ${ELLIPSIS} ${String(omitted)} more`);
      }
      sections.push(lines.join("\n"));
    }

    const formatTaskLine = (task: TaskWithCode, includeBlockReason: boolean): string => {
      const code = task.code ?? task.id;
      const title = clipPlanningText(compactSingleLine(task.title), limits.titleChars);
      if (!includeBlockReason) {
        const inlineHuman =
          task.status === "in_progress" && task.needsHuman !== undefined
            ? ` (needs human: ${clipPlanningText(compactSingleLine(task.needsHuman), 50)})`
            : "";
        return `  - ${code}: ${title}${inlineHuman}`;
      }
      const reasons: string[] = [];
      const blockerCodes = blockersByTaskId.get(task.id) ?? [];
      if (blockerCodes.length > 0) {
        const shownBlockers = blockerCodes.slice(0, 3).join(", ");
        const extraBlockers =
          blockerCodes.length > 3 ? `, ${ELLIPSIS} ${String(blockerCodes.length - 3)} more` : "";
        reasons.push(`blocked by ${shownBlockers}${extraBlockers}`);
      }
      if (task.needsHuman !== undefined) {
        reasons.push(`needs human: ${clipPlanningText(compactSingleLine(task.needsHuman), 60)}`);
      }
      return `  - ${code}: ${title}${reasons.length > 0 ? ` (${reasons.join("; ")})` : ""}`;
    };

    const appendBucket = (
      lines: string[],
      label: string,
      bucket: readonly TaskWithCode[],
      includeBlockReason = false,
    ): void => {
      if (bucket.length === 0) {
        lines.push(`- ${label} (0): none`);
        return;
      }
      lines.push(`- ${label} (${String(bucket.length)}):`);
      const shown = bucket.slice(0, limits.taskCap);
      for (const task of shown) {
        lines.push(formatTaskLine(task, includeBlockReason));
      }
      const omitted = bucket.length - shown.length;
      if (omitted > 0) {
        lines.push(`  - ${ELLIPSIS} ${String(omitted)} more`);
      }
    };

    const taskLines = [
      `### Open tasks (${String(openTasks.length)} total — ${String(inProgress.length)} in progress, ${String(todo.length)} todo, ${String(blocked.length)} blocked, ${String(pendingApproval.length)} pending approval)`,
    ];
    appendBucket(taskLines, "In progress", inProgress, false);
    appendBucket(taskLines, "Todo", todo, false);
    appendBucket(taskLines, "Blocked", blocked, true);
    appendBucket(taskLines, "Pending approval", pendingApproval, false);
    sections.push(taskLines.join("\n"));

    if (recentNotes.length > 0) {
      const shown = recentNotes.slice(0, limits.noteCap);
      const lines = ["### Recent decisions & comments"];
      for (const note of shown) {
        const tag =
          note.kind === "decision"
            ? "decision"
            : note.author
              ? `comment by ${clipPlanningText(compactSingleLine(note.author), 30)}`
              : "comment";
        lines.push(`- ${compactSingleLine(note.taskCode)} (${tag}): ${clipPlanningText(compactSingleLine(note.text), limits.snippetChars)}`);
      }
      const omitted = totalNotesCount - shown.length;
      if (omitted > 0) {
        lines.push(`- ${ELLIPSIS} ${String(omitted)} more`);
      }
      sections.push(lines.join("\n"));
    }

    sections.push(PLANNING_CONTEXT_MCP_FOOTER);
    return sections.join("\n\n");
  };

  let rendered = "";
  for (const tier of PLANNING_CONTEXT_TIERS) {
    rendered = renderTier(tier);
    if (rendered.length <= maxChars) {
      return rendered;
    }
  }

  const suffix = `\n${ELLIPSIS}\n\n${PLANNING_CONTEXT_MCP_FOOTER}`;
  if (suffix.length >= maxChars) {
    return clipPlanningText(rendered, maxChars);
  }
  return `${rendered.slice(0, maxChars - suffix.length).trimEnd()}${suffix}`;
}

/**
 * The first prompt of a project-level thread (#BIT-127, #BIT-270, #BIT-271). Work threads warn the
 * agent not to touch Bitig tasks unless asked; planning threads instruct the agent to act as a
 * read-only planning partner and optionally prepend a `<bitig-project-context>` block.
 */
export function buildProjectT3LaunchPrompt(input: {
  readonly project: { readonly name: string; readonly key?: string | undefined };
  readonly prompt: string;
  readonly mode?: ProjectT3ThreadMode | undefined;
  readonly context?: string | undefined;
  /** Bitig conversation record id, given to planning agents (#BIT-275). */
  readonly conversationId?: string | undefined;
}): string {
  const mode = input.mode ?? DEFAULT_PROJECT_T3_THREAD_MODE;
  if (mode === "planning") {
    const trimmedContext = input.context?.trim();
    const sanitizedContext = trimmedContext ? sanitizePlanningContextText(trimmedContext) : "";
    return [
      `Planning conversation for Bitig project ${formatProjectT3Label(input.project)}.`,
      PROJECT_PLANNING_INSTRUCTIONS,
      ...(input.conversationId ? [planningConversationLine(input.conversationId)] : []),
      ...(sanitizedContext
        ? ["", PROJECT_T3_CONTEXT_OPEN_TAG, sanitizedContext, PROJECT_T3_CONTEXT_CLOSE_TAG]
        : []),
      "",
      input.prompt.trim(),
    ].join("\n");
  }
  return [
    `Project-level message from Bitig project ${formatProjectT3Label(input.project)}.`,
    "There is no Bitig task for this thread: do not create, update, or complete Bitig tasks unless asked to.",
    "",
    input.prompt.trim(),
  ].join("\n");
}

const IDEA_PLANNING_HEADER_LINE = "Planning conversation without a Bitig project.";
const IDEA_PLANNING_INSTRUCTIONS =
  "Answer as a planning partner for a new idea: ask questions, compare options and shape the scope. Never edit files " +
  "or run destructive commands. There is no Bitig project yet, so do not create, update, or complete Bitig tasks " +
  "until the person has created a project from this conversation.";

/** The first prompt of a conversation without a project (#BIT-277). */
export function buildIdeaT3LaunchPrompt(input: { readonly prompt: string; readonly conversationId: string }): string {
  return [
    IDEA_PLANNING_HEADER_LINE,
    IDEA_PLANNING_INSTRUCTIONS,
    `This Bitig conversation id is ${input.conversationId}. Once a project exists, pass it as \`sourceThreadId\` every time you call \`add_task\`.`,
    "",
    input.prompt.trim(),
  ].join("\n");
}

const IDEA_LAUNCH_PROMPT_HEADER_PATTERN =
  /^Planning conversation without a Bitig project\.\n[^\n]+\nThis Bitig conversation id is [^\n]+\n\n/;

/** The line put before a follow-up after a project thread switches models. */
export function buildProjectT3ModelSwitchNotice(to: string): string {
  return `The thread switched to ${to}. Continue from the conversation so far.`;
}

const PROJECT_LAUNCH_PROMPT_HEADER_PATTERN =
  /^Project-level message from Bitig project [^\n]+\nThere is no Bitig task for this thread: do not create, update, or complete Bitig tasks unless asked to\.\n\n/;

const PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN =
  /^Planning conversation for Bitig project [^\n]+\nAnswer as a planning partner: read the code and docs freely, never edit files or run destructive commands, and use Bitig MCP to read tasks \(`list_tasks`, `get_task`, `list_comments`\) and to draft tasks with `add_task` \(drafted tasks stay pending approval — do not start, complete, or delete tasks\)\.\n(?:This Bitig conversation id is [^\n]+\n)?\n/;

const PROJECT_PLANNING_CONTEXT_BLOCK_PATTERN =
  /^<bitig-project-context>\n([\s\S]*?)\n<\/bitig-project-context>\n\n/;

const PROJECT_MODEL_SWITCH_NOTICE_PATTERN =
  /^The thread switched to [^\n]+\. Continue from the conversation so far\.\n\n/;

/**
 * Extracts the injected `<bitig-project-context>` Markdown block from a planning thread's initial
 * user message (#BIT-271), or `undefined` when the message has no injected planning context.
 */
export function extractProjectT3PlanningContext(text: string): string | undefined {
  if (!PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN.test(text)) {
    return undefined;
  }
  const afterHeader = text.replace(PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN, "");
  const match = PROJECT_PLANNING_CONTEXT_BLOCK_PATTERN.exec(afterHeader);
  const extracted = match?.[1]?.trim();
  return extracted && extracted.length > 0 ? extracted : undefined;
}

/**
 * Strips the synthetic Bitig launch header, injected planning context block, or model-switch notice
 * from a person's project-level prompt so the conversation view shows only what the person wrote
 * (#BIT-131, #BIT-270, #BIT-271).
 */
export function stripProjectT3PromptHeader(text: string): string {
  if (PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN.test(text)) {
    return text
      .replace(PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN, "")
      .replace(PROJECT_PLANNING_CONTEXT_BLOCK_PATTERN, "")
      .replace(PROJECT_MODEL_SWITCH_NOTICE_PATTERN, "");
  }
  return text
    .replace(IDEA_LAUNCH_PROMPT_HEADER_PATTERN, "")
    .replace(PROJECT_LAUNCH_PROMPT_HEADER_PATTERN, "")
    .replace(PROJECT_MODEL_SWITCH_NOTICE_PATTERN, "");
}

const GENERIC_CONVERSATION_OPENERS: ReadonlySet<string> = new Set([
  "hi",
  "hello",
  "hey",
  "yo",
  "help",
  "question",
  "project message",
  "ping",
]);

const CONVERSATION_TITLE_LEAD_IN_PATTERNS: readonly RegExp[] = [
  /^(?:hey|hi|hello)\b[,!.\s:-]*/i,
  /^(?:can|could|would|will)\s+(?:you|we)\s+(?:please\s+)?(?:help\s+(?:me|us)\s+(?:to\s+|with\s+)?)?/i,
  /^(?:please\s+)?help\s+(?:me|us)\s+(?:to\s+|with\s+)?/i,
  /^(?:i\s+(?:want|need|would\s+like)|i'd\s+like|we\s+(?:want|need|should)|let's|let\s+us)\s+(?:to\s+)?/i,
  /^please\s+/i,
];

const TRAILING_TITLE_STOP_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "how",
  "if",
  "in",
  "into",
  "of",
  "on",
  "or",
  "that",
  "the",
  "to",
  "whether",
  "which",
  "with",
]);

function extractFirstCleanTitleLine(raw: string): string {
  const withoutHeader = stripProjectT3PromptHeader(raw).replace(/```[\s\S]*?```/g, " ");
  for (const rawLine of withoutHeader.split("\n")) {
    const cleaned = rawLine
      .trim()
      .replace(/^(?:#+\s+|[-*+>]\s+|\d+\.\s+)/, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`~]+/g, "")
      .replace(/\u2026+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (/[a-zA-Z0-9\u00C0-\u024F]/u.test(cleaned)) {
      return cleaned;
    }
  }
  return "";
}

/**
 * Derives a readable 3–6 word title after the first assistant reply arrives (#BIT-273).
 * Uses the person's opening prompt (falling back to the assistant's reply when the prompt is just
 * a greeting), strips conversational filler, and keeps already-short prompts intact.
 */
export function deriveProjectT3ShortTitle(input: {
  readonly promptOrTitle: string;
  readonly assistantReply?: string | undefined;
}): string {
  const fromPrompt = extractFirstCleanTitleLine(input.promptOrTitle);
  const normalizedPrompt = fromPrompt.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
  const fromAssistant = input.assistantReply ? extractFirstCleanTitleLine(input.assistantReply) : "";
  let candidate =
    (!fromPrompt || GENERIC_CONVERSATION_OPENERS.has(normalizedPrompt)) && fromAssistant
      ? fromAssistant
      : fromPrompt || fromAssistant;
  if (!candidate) {
    return "Project message";
  }

  let strippedPrefix = false;
  for (const pattern of CONVERSATION_TITLE_LEAD_IN_PATTERNS) {
    const next = candidate.replace(pattern, "").trim();
    if (next && next !== candidate && next.split(/\s+/).length >= 2) {
      candidate = next;
      strippedPrefix = true;
    }
  }

  const firstClause = candidate.split(/(?:[.!?;]\s+|\s+[\u2014\u2013-]\s+)/)[0]?.trim() ?? "";
  if (firstClause && firstClause.split(/\s+/).length >= 3) {
    candidate = firstClause;
  }

  const words = candidate.split(/\s+/).filter((word) => word.length > 0);
  let result: string;
  if (words.length > PROJECT_T3_SHORT_TITLE_MAX_WORDS) {
    const kept = words.slice(0, PROJECT_T3_SHORT_TITLE_MAX_WORDS);
    kept[kept.length - 1] = (kept[kept.length - 1] ?? "").replace(/[,:;?.!-]+$/g, "");
    while (kept.length > 3) {
      const tail = (kept[kept.length - 1] ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!tail || TRAILING_TITLE_STOP_WORDS.has(tail)) {
        kept.pop();
      } else {
        kept[kept.length - 1] = (kept[kept.length - 1] ?? "").replace(/[,:;?.!-]+$/g, "");
        break;
      }
    }
    result = kept.join(" ").replace(/[,:;?.!-]+$/g, "").trim();
  } else {
    result = words.join(" ").replace(/[,:;-]+$/g, "").trim();
  }

  if (strippedPrefix && result.length > 0) {
    result = `${result.charAt(0).toUpperCase()}${result.slice(1)}`;
  }

  if (!result) {
    return "Project message";
  }
  return result.length <= PROJECT_T3_SHORT_TITLE_MAX_CHARS
    ? result
    : `${result.slice(0, PROJECT_T3_SHORT_TITLE_MAX_CHARS - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}

export const T3_THREAD_MESSAGE_ROLES = ["user", "assistant"] as const;
export type T3ThreadMessageRole = (typeof T3_THREAD_MESSAGE_ROLES)[number];
export const T3ThreadMessageRoleSchema = z.enum(T3_THREAD_MESSAGE_ROLES);

/** Max messages returned in a single page when reading a project T3 thread (#BIT-131). */
export const PROJECT_T3_MESSAGES_PAGE_LIMIT = 100;
/** Max characters kept per message when reading a project T3 thread (#BIT-131). */
export const PROJECT_T3_MESSAGE_MAX_CHARS = 20_000;

/** One user or assistant message from `t3_thread_read` (`view: "messages"`, #BIT-131). */
export const T3ThreadMessageSchema = z.strictObject({
  position: z.number().int().min(0),
  role: T3ThreadMessageRoleSchema,
  text: z.string(),
  truncated: z.boolean(),
  status: z.string().trim().min(1).max(100).exactOptional(),
  updatedAt: z.string().trim().min(1).max(100).exactOptional(),
});

export type T3ThreadMessage = z.output<typeof T3ThreadMessageSchema>;

export interface ProjectT3ThreadMessagesResponse {
  readonly thread: ProjectT3Thread;
  readonly messages: T3ThreadMessage[];
  readonly nextPosition: number | null;
  readonly hasMore: boolean;
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  readonly stopReason?: string | undefined;
}

/**
 * Run states in which a thread may switch models: it waits on a person, or its turn has ended
 * (finished, stopped, or failed, which covers usage-limit stops). Never mid-turn (`working`), and
 * never `offline`, where the host cannot be reached.
 */
export const T3_MODEL_SWITCH_ALLOWED_STATES: readonly AgentRunState[] = [
  "waiting_for_approval",
  "finished",
  "stopped",
  "failed",
];

export function canSwitchT3Model(state: AgentRunState): boolean {
  return T3_MODEL_SWITCH_ALLOWED_STATES.includes(state);
}

function sortedOptions(options: readonly T3ModelSelectionOption[] | undefined): T3ModelSelectionOption[] {
  return [...(options ?? [])].sort((a, b) => a.id.localeCompare(b.id));
}

/** Whether two model selections name the same provider instance, model and option values. */
export function isSameT3ModelSelection(a: T3ModelSelection, b: T3ModelSelection): boolean {
  if (a.providerInstanceId !== b.providerInstanceId || a.model !== b.model) return false;
  const left = sortedOptions(a.options);
  const right = sortedOptions(b.options);
  return (
    left.length === right.length &&
    left.every((opt, i) => {
      const other = right[i];
      return opt.id === other?.id && opt.value === other.value;
    })
  );
}

/** A short label for a model selection, e.g. `claude-opus-5-5 (claudeAgent, effort: high)`. */
export function formatT3ModelSelection(selection: {
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly options?: readonly T3ModelSelectionOption[] | undefined;
}): string {
  const model = selection.model ?? "the default model";
  const details = [
    ...(selection.providerInstanceId ? [selection.providerInstanceId] : []),
    ...sortedOptions(selection.options).map((opt) => `${opt.id}: ${String(opt.value)}`),
  ];
  return details.length > 0 ? `${model} (${details.join(", ")})` : model;
}

/** The comment recorded on a task when its thread switches models. */
export function buildT3ModelSwitchComment(from: string, to: string): string {
  return `Model switched from ${from} to ${to}.`;
}

/**
 * The line put before a person's reply after a model switch. The new model receives only a bounded
 * history from T3, so it is told to restore context from the task's Bitig checkpoint first.
 */
export function buildT3ModelSwitchNotice(taskLabel: string, to: string): string {
  return (
    `The thread switched to ${to}. Before continuing, restore context for ${taskLabel}: call ` +
    `resume_from_checkpoint({ taskId: "${taskLabel}" }) if that tool is available, otherwise call ` +
    `get_task({ id: "${taskLabel}" }); then read the task's comments. A missing checkpoint tool is not a blocker.`
  );
}

export const StopT3RunInputSchema = z.strictObject({
  reason: z.string().trim().min(1).max(2000).exactOptional(),
});

export type StopT3RunInput = z.input<typeof StopT3RunInputSchema>;

export const RespondT3QuestionInputSchema = z.strictObject({
  requestId: z.string().trim().min(1).max(256),
  answers: z.record(
    z.string().min(1).max(200),
    z.union([z.string().max(4000), z.array(z.string().max(4000)).max(50)]),
  ),
});

export type RespondT3QuestionInput = z.input<typeof RespondT3QuestionInputSchema>;
export const RespondT3PendingRequestInputSchema = RespondT3QuestionInputSchema;
export type RespondT3PendingRequestInput = RespondT3QuestionInput;

const HTTP_URL_PATTERN =
  /^(https?):\/\/(?:([^/@?#]+)@)?(\[[0-9a-fA-F:]+\]|[^/?#:]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/;

function throwUrlValidationError(rawUrl: string, message: string): never {
  throw new ValidationError("normalizeT3McpUrl", [
    {
      code: "custom",
      path: ["mcpUrl"],
      message,
      input: rawUrl,
    },
  ]);
}

/**
 * Validates and normalizes a T3 Connect `/mcp` URL.
 * Requires HTTPS (or HTTP on localhost / 127.0.0.1 / [::1] for local testing) and `/mcp` path.
 */
export function normalizeT3McpUrl(rawUrl: string): { mcpUrl: string; origin: string } {
  const trimmed = rawUrl.trim();
  const match = HTTP_URL_PATTERN.exec(trimmed);
  if (!match) {
    throwUrlValidationError(rawUrl, "T3 MCP URL must be a valid URL (e.g. https://<host>/mcp)");
  }

  const scheme = (match[1] ?? "").toLowerCase();
  const userInfo = (match[2] ?? "");
  const hostname = (match[3] ?? "").toLowerCase();
  const port = (match[4] ?? "");
  const pathname = (match[5] ?? "");
  const query = (match[6] ?? "");
  const hash = (match[7] ?? "");

  if (userInfo !== "") {
    throwUrlValidationError(rawUrl, "T3 MCP URL must not contain credentials");
  }

  const isHttps = scheme === "https";
  const isLoopbackHttp = scheme === "http" && LOOPBACK_HOSTS.has(hostname);
  if (!isHttps && !isLoopbackHttp) {
    throwUrlValidationError(rawUrl, "T3 MCP URL must use https:// (or http:// on localhost)");
  }

  if (query !== "" || hash !== "") {
    throwUrlValidationError(rawUrl, "T3 MCP URL must not contain query parameters or fragments");
  }

  const defaultPort = (scheme === "https" && port === "443") || (scheme === "http" && port === "80");
  const hostAuthority = port !== "" && !defaultPort ? `${hostname}:${port}` : hostname;
  const origin = `${scheme}://${hostAuthority}`;

  const cleanPath = pathname.replace(/\/+$/u, "");
  if (cleanPath === "" || cleanPath === "/mcp") {
    return {
      origin,
      mcpUrl: `${origin}/mcp`,
    };
  }

  throwUrlValidationError(rawUrl, "T3 MCP URL path must be /mcp");
}

export function computeT3ConnectionStatus(
  record: {
    readonly id?: string | null | undefined;
    readonly label?: string | null | undefined;
    readonly kind?: T3HostKind | null | undefined;
    readonly projectsRoot?: string | null | undefined;
    readonly mcpUrl: string;
    readonly issuer: string;
    readonly scope?: string | null | undefined;
    readonly connectedAt: number;
    readonly expiresAt: number;
  } | null,
  nowMs: number = Date.now(),
): T3ConnectionStatus {
  if (record === null) {
    return { connected: false };
  }
  const remainingMs = record.expiresAt - nowMs;
  const expired = remainingMs <= 0;
  const expiringSoon = !expired && remainingMs <= T3_EXPIRY_WARNING_MS;
  const expiresInDays = Math.max(0, Math.ceil(remainingMs / MS_PER_DAY));
  return {
    connected: true,
    ...(record.id ? { id: record.id } : {}),
    ...(record.label ? { label: record.label } : {}),
    ...(record.kind ? { kind: record.kind } : {}),
    ...(record.projectsRoot ? { projectsRoot: record.projectsRoot } : {}),
    mcpUrl: record.mcpUrl,
    issuer: record.issuer,
    ...(record.scope ? { scope: record.scope } : {}),
    connectedAt: new Date(record.connectedAt).toISOString(),
    expiresAt: new Date(record.expiresAt).toISOString(),
    expiresInDays,
    expiringSoon,
    expired,
  };
}

export function computeT3HostConnectionStatus(
  record: {
    readonly id: string;
    readonly label?: string | null | undefined;
    readonly kind?: T3HostKind | null | undefined;
    readonly projectsRoot?: string | null | undefined;
    readonly mcpUrl: string;
    readonly issuer: string;
    readonly scope?: string | null | undefined;
    readonly connectedAt: number;
    readonly expiresAt: number;
  },
  nowMs: number = Date.now(),
): T3HostConnectionStatus {
  const kind: T3HostKind = record.kind === "container" ? "container" : "user";
  const projectsRoot = record.projectsRoot ?? defaultT3HostProjectsRoot(kind);
  const remainingMs = record.expiresAt - nowMs;
  const expired = remainingMs <= 0;
  const expiringSoon = !expired && remainingMs <= T3_EXPIRY_WARNING_MS;
  const expiresInDays = Math.max(0, Math.ceil(remainingMs / MS_PER_DAY));
  return {
    id: record.id,
    ...(record.label ? { label: record.label } : {}),
    kind,
    projectsRoot,
    connected: true,
    mcpUrl: record.mcpUrl,
    issuer: record.issuer,
    ...(record.scope ? { scope: record.scope } : {}),
    connectedAt: new Date(record.connectedAt).toISOString(),
    expiresAt: new Date(record.expiresAt).toISOString(),
    expiresInDays,
    expiringSoon,
    expired,
  };
}

export interface BuildT3LaunchPromptInput {
  readonly gitMetadataRunId?: string | undefined;
  readonly task: Task;
  readonly taskCode?: string | undefined;
  readonly code?: string | undefined;
  readonly projectName?: string | undefined;
  readonly comments?: readonly Comment[] | undefined;
  /** Attachments on the task itself (small text inlined; others listed with `get_attachment`, #BIT-304). */
  readonly attachments?: readonly PromptAttachment[] | undefined;
  /** Umbrella/parent task attachments included for child tasks (#BIT-304). */
  readonly umbrellaAttachments?: readonly PromptAttachment[] | undefined;
  /** Umbrella task code for labeling umbrella attachments when not already implied by `parentTaskCode` (#BIT-304). */
  readonly umbrellaTaskCode?: string | undefined;
  /** Set when an umbrella task's session started this task as a child session (#BIT-141). */
  readonly parentTaskCode?: string | undefined;
  /** Branch created for a child session from the umbrella's worktree (e.g. `bitig/<child-code>`, #BIT-190). */
  readonly childBranch?: string | undefined;
  /** Declared path globs (`touches`) from the child task's run profile (#BIT-190). */
  readonly declaredTouches?: readonly string[] | undefined;
  /** Latest checkpoint snapshot to seed a fresh follow-up session (#BIT-165). */
  readonly checkpoint?: Checkpoint | null | undefined;
  /** Prior run's Git branch/commit/diff/PR summary when relaunching in a fresh session (#BIT-165). */
  readonly priorGitMetadata?: T3GitMetadata | undefined;
  /** The person's follow-up instruction that triggered a fresh session (#BIT-165). */
  readonly followUpComment?:
    | {
        readonly author: string;
        readonly body: string;
        readonly attachments?: readonly T3CommentAttachmentInfo[] | undefined;
      }
    | undefined;
  /** Override `clientRequestId` so a relaunched thread gets a distinct idempotency key (#BIT-165). */
  readonly clientRequestId?: string | undefined;
  /** Approval gates on for the task; the agent asks with `request_approval` before such actions (#BIT-288). */
  readonly approvalGates?: readonly ApprovalGate[] | undefined;
}

export interface BuiltT3LaunchPrompt {
  readonly title: string;
  readonly clientRequestId: string;
  readonly prompt: string;
}

function formatPriorGitSummaryLines(git: T3GitMetadata): string[] {
  const parts: string[] = [];
  if (git.branch) {
    parts.push(`branch \`${git.branch}\``);
  }
  if (git.headSha) {
    parts.push(`commit \`${git.headSha.slice(0, T3_SHORT_SHA_LENGTH)}\``);
  }
  if (git.diffStat) {
    parts.push(
      `${String(git.diffStat.filesChanged)} files changed (+${String(git.diffStat.insertions)} / -${String(git.diffStat.deletions)})`,
    );
  }
  if (git.pullRequestUrls && git.pullRequestUrls.length > 0) {
    parts.push(`PRs: ${git.pullRequestUrls.join(", ")}`);
  }
  return parts.length > 0 ? [`- **Prior Git State:** ${parts.join(" · ")}`] : [];
}

function formatCheckpointSnapshotSection(checkpoint: Checkpoint, priorGitMetadata?: T3GitMetadata): string {
  const { stateSnapshot } = checkpoint;
  const lines: string[] = [
    "## Latest Checkpoint (from prior session)",
    "",
    `- **Step:** ${String(checkpoint.stepIndex)} (${checkpoint.status})`,
    `- **Summary:** ${truncateText(stateSnapshot.summary, T3_HANDBACK_TEXT_MAX)}`,
  ];
  if (stateSnapshot.modifiedArtifacts.length > 0) {
    lines.push(
      `- **Modified Artifacts:** ${truncateText(stateSnapshot.modifiedArtifacts.join(", "), T3_HANDBACK_TEXT_MAX)}`,
    );
  }
  if (stateSnapshot.decisionsMade.length > 0) {
    lines.push(`- **Decisions Made:** ${truncateText(stateSnapshot.decisionsMade.join("; "), T3_HANDBACK_TEXT_MAX)}`);
  }
  if (stateSnapshot.nextStepInstructions.trim().length > 0) {
    lines.push(
      `- **Next Step Instructions:** ${truncateText(stateSnapshot.nextStepInstructions, T3_HANDBACK_TEXT_MAX)}`,
    );
  }
  if (priorGitMetadata) {
    lines.push(...formatPriorGitSummaryLines(priorGitMetadata));
  }
  return lines.join("\n");
}

/**
 * Formats the thread title, idempotency key (`clientRequestId`), and initial prompt
 * with standing Bitig MCP instructions for launching a T3 thread on a task.
 */
export function buildT3LaunchPrompt({
  gitMetadataRunId,
  task,
  taskCode,
  code: codeAlias,
  comments = [],
  attachments = [],
  umbrellaAttachments = [],
  umbrellaTaskCode,
  parentTaskCode,
  childBranch,
  declaredTouches,
  checkpoint,
  priorGitMetadata,
  followUpComment,
  clientRequestId,
  approvalGates = [],
}: BuildT3LaunchPromptInput): BuiltT3LaunchPrompt {
  const code = (taskCode ?? codeAlias ?? "").trim() || task.id;
  const title = `${code} ${task.title}`.slice(0, 512);
  const sections: string[] = [`# ${code}: ${task.title}`];
  const { taskSection: taskAttachmentsSection, umbrellaSection: umbrellaAttachmentsSection } =
    formatLaunchPromptAttachmentSections({
      taskAttachments: attachments,
      umbrellaAttachments,
      umbrellaTaskCode: umbrellaTaskCode ?? parentTaskCode,
    });
  if (gitMetadataRunId) {
    sections.push(
      `## Git metadata reporting\n\nBefore every final response (whether completing the task, pausing for human input, or replying to a follow-up comment) and before calling complete_task, call report_t3_git_metadata with taskId "${code}", runId "${gitMetadataRunId}", and metadata (omit threadId unless you know the exact T3 thread ID — never substitute a provider-local thread or conversation ID such as CODEX_THREAD_ID). Read branch with git branch --show-current (if you merged the branch into master or main and detached the worktree, report that target branch instead of null), headSha with git rev-parse HEAD, worktreePath with git rev-parse --show-toplevel, dirty as true when git status --porcelain --untracked-files=no is non-empty or false when clean, changedPaths with git diff --name-only HEAD (or git show --name-only --format="" HEAD when already committed), and diffStat with git diff HEAD --numstat when uncommitted tracked changes exist, or git show --numstat --format="" HEAD when your changes are already committed (exclude untracked files; count binary files but not binary lines). diffStat is { filesChanged, insertions, deletions }. Include known HTTP(S) pullRequestUrls. Omit unknown fields, use null to clear branch/headSha/worktreePath/dirty/changedPaths/diffStat, and [] for a known empty PR list. Never guess values or substitute another run's identity. If reporting fails, mention it in your final task comment.`,
    );
  }

  if (task.description.trim().length > 0) {
    sections.push(`## Description\n\n${task.description.trim()}`);
  }

  if (task.checklist && task.checklist.length > 0) {
    const items = task.checklist
      .map((item, idx) => `${String(idx + 1)}. [${item.done ? "x" : " "}] ${item.text}`)
      .join("\n");
    sections.push(`## Checklist\n\n${items}`);
  }

  if (taskAttachmentsSection) {
    sections.push(taskAttachmentsSection);
  }

  if (checkpoint) {
    sections.push(formatCheckpointSnapshotSection(checkpoint, priorGitMetadata));
  } else if (priorGitMetadata) {
    const gitLines = formatPriorGitSummaryLines(priorGitMetadata);
    if (gitLines.length > 0) {
      sections.push(["## Prior Session Git State", "", ...gitLines].join("\n"));
    }
  }

  if (comments.length > 0) {
    const recent = comments.slice(-T3_PROMPT_COMMENTS_LIMIT);
    const formatted = recent
      .map((c) => {
        const who = c.author ?? c.authorType;
        return `- **${who}** (${c.createdAt}): ${c.body.trim()}`;
      })
      .join("\n");
    sections.push(`## Recent Comments\n\n${formatted}`);
  }

  if (followUpComment) {
    const attachmentContext = formatT3CommentAttachmentContext(
      followUpComment.body,
      followUpComment.attachments,
    );
    sections.push(
      [
        "## Follow-Up Instruction (Fresh T3 Session)",
        "",
        `This is a fresh T3 session continuing ${code} after the previous thread was settled. Follow this instruction from **${followUpComment.author}**:`,
        "",
        followUpComment.body.trim(),
        ...(attachmentContext ? ["", attachmentContext] : []),
      ].join("\n"),
    );
  }

  const parentCode = parentTaskCode?.trim();
  if (parentCode) {
    const resolvedChildBranch = (childBranch ?? "").trim() || `bitig/${code}`;
    const touchesInstruction =
      declaredTouches && declaredTouches.length > 0
        ? `- Stay inside your declared paths (${declaredTouches.map((p) => `\`${p}\``).join(", ")}) and say so in a comment on ${code} if you had to leave them.`
        : `- Stay inside your declared paths (\`touches\`) and say so in a comment on ${code} if you had to leave them.`;
    sections.push(
      [
        "## Umbrella Task",
        "",
        `This session was started from the T3 session of umbrella task ${parentCode}. Work only on ${code}; do not start, update, or complete ${parentCode}.`,
        `- Work only in your own worktree and on your own branch (\`${resolvedChildBranch}\`, branched from ${parentCode}'s worktree). Do not touch ${parentCode}'s worktree.`,
        touchesInstruction,
        `- Commit your changes on \`${resolvedChildBranch}\`. Do not merge and do not open a pull request (${parentCode} merges child branches and opens one pull request from its integration branch).`,
        `- Report git metadata via \`report_t3_git_metadata\` (including \`branch\`, \`headSha\`, \`worktreePath\`, \`dirty: false\`, \`changedPaths\`, and \`diffStat\`), then when ${code} is finished and verified, post the final comment and call \`complete_task({ id: "${code}" })\`: Bitig then hands your final comment and latest checkpoint back to ${parentCode}'s session.`,
      ].join("\n"),
    );
  }

  if (umbrellaAttachmentsSection) {
    sections.push(umbrellaAttachmentsSection);
  }

  const gatesSection = formatApprovalGatesSection(approvalGates, code);
  if (gatesSection) {
    sections.push(gatesSection);
  }

  sections.push(
    [
      "## Standing Instructions (Bitig MCP)",
      `1. Call \`get_task({ id: "${code}" })\` first to inspect current state. If \`resume_from_checkpoint\` is available in this session, also call \`resume_from_checkpoint({ taskId: "${code}" })\` to load any prior checkpoint; if it is not available, continue from \`get_task\` and the task's comments.`,
      `2. Call \`save_checkpoint\` (or post a short progress comment if unavailable) after each checklist step and before any long exploration, so Bitig shows progress during long turns. Keep the run plan in the checklist: if it is empty, write it once with \`set_plan({ task: "${code}", steps: [...] })\`; if it already has steps, work against them. Mark each step \`set_plan_step({ task: "${code}", index, status: "doing" })\` when you start it (index is 1-based) and \`done\` when it is verified. A step you do not do gets \`skipped\` with a \`note\`. Never replace a checklist a person wrote: ask with \`needsHuman\` instead. When a check command gives its final result, record it once with \`report_checks({ task: "${code}", command, status, summary })\`. A missing checkpoint tool is never a reason to stop or to set \`needsHuman\`.`,
      `3. Call \`add_comment({ taskId: "${code}", body: ... })\` to record key findings, decisions, or verification output.`,
      "4. Use Bitig MCP commands for task state, comments, and checkpoints. Use project commands only when they are needed to implement or verify the task; run long commands in the foreground or mark background commands awaited so T3 keeps the run active until they finish, report command failures, and do not claim unverified work is complete.",
      `5. If you need a person's decision, approval, credentials, or clarification, post a comment on ${code} that states the exact question and current progress, then set \`needsHuman\` via \`update_task({ id: "${code}", needsHuman: "<what you need>" })\`. Stop the run without polling or waiting for a reply. On a later follow-up, read the person's comment and task state before continuing; clear \`needsHuman\` only after the request is resolved.`,
      `6. Before ending any turn, the task must be in exactly one of: \`done\` (\`complete_task\`), waiting on a person (\`needsHuman\` set), or waiting on child sessions. Asking a question only in the T3 reply is not enough. Before every final response in T3, report git metadata via \`report_t3_git_metadata\` and post that same substantive response as a comment on ${code} with the outcome, work done, verification, and any next action. Do this for completion, partial progress, failure, and blocked work; the comment in step 5 can satisfy this rule. If Bitig MCP cannot post the comment, say so explicitly in the T3 response.`,
      `7. When the work is finished and verified, report git metadata via \`report_t3_git_metadata\` and post the final comment first, then move the task to \`done\` via \`complete_task({ id: "${code}" })\`. Leave unfinished or unverified work \`in_progress\` with \`needsHuman\` set (unless waiting on child sessions).`,
      "8. Never move the task to `archived` — a human reviews `done` tasks and archives them.",
      `9. Checklist items are steps of ${code}, not separate tasks: do them in this session and never start child sessions for them. If ${code} is an umbrella over other Bitig tasks (tasks it mentions or that depend on it), work in your own worktree on integration branch \`bitig/${code}\`. Before starting children, commit your own work so the worktree has no uncommitted tracked changes and call \`report_t3_git_metadata\` with \`branch\`, \`headSha\`, \`worktreePath\`, and \`dirty: false\` (child launches are refused until the umbrella run has reported them and when uncommitted tracked changes exist). Then call \`start_ready_children({ parentTaskId: "${code}" })\` to start the next batch of approved, unblocked, non-overlapping child tasks in parallel (or \`start_t3_thread({ taskId: "<child-code>", parentTaskId: "${code}" })\` for a single child). Start a batch, then end your turn without polling: Bitig resumes this thread once all running children in the batch have finished with each child's result, branch, head commit, diff stat, and completion context. When resumed, merge each finished child branch (\`bitig/<child-code>\`) into \`bitig/${code}\` in task \`order\` (merging with care any child flagged for leaving its declared paths), resolve conflicts, run \`make check\`, call \`report_child_merge({ parentTaskId: "${code}", childTaskId: "<child-code>", mergedSha: "<sha>" })\`, and remove that child's worktree and branch (\`git worktree remove\` and \`git branch -d\`). A conflict you cannot resolve safely, or a failing \`make check\`, sets \`needsHuman\` on ${code}. Otherwise report updated git metadata on ${code} and start the next batch (whose children branch from the updated umbrella head). When all children are merged, open one pull request from \`bitig/${code}\` (nothing auto-merges to the default branch).`,
    ].join("\n"),
  );

  return {
    title,
    clientRequestId: (clientRequestId ?? "").trim() || code,
    prompt: sections.join("\n\n"),
  };
}

/**
 * Maps a T3 thread's live read state, pending requests, and pending background work onto Bitig's
 * display-only `AgentRunState`. Never mutates the Bitig task's status.
 */
export function deriveLiveAgentRunState(input: {
  readonly threadStatus?: string | null | undefined;
  readonly activeRunId?: string | null | undefined;
  readonly pendingRequestCount?: number | undefined;
  readonly latestRunStatus?: string | null | undefined;
  readonly settled?: boolean | undefined;
  readonly pendingQuestionIds?: readonly string[] | undefined;
  readonly pendingBackgroundTasks?: readonly T3PendingBackgroundTask[] | undefined;
  readonly thread?: T3ThreadSummary | undefined;
  readonly recentRuns?: readonly T3RunSummary[] | undefined;
  readonly pendingRequestIds?: readonly string[] | undefined;
}): AgentRunState {
  const threadStatus = input.threadStatus ?? input.thread?.status ?? undefined;
  const activeRunId = input.activeRunId ?? input.thread?.activeRunId ?? undefined;
  const pendingRequestCount = input.pendingRequestCount ?? input.thread?.pendingRequestCount;
  const latestRun = input.recentRuns?.[0];
  const latestRunStatus = input.latestRunStatus ?? latestRun?.status ?? latestRun?.state ?? undefined;
  const pendingIds = input.pendingQuestionIds ?? input.pendingRequestIds;
  const pendingBackgroundTasks = input.pendingBackgroundTasks ?? input.thread?.pendingBackgroundTasks;
  const hasPendingBackgroundWork =
    pendingBackgroundTasks?.some((task) => {
      const id = task.taskId.trim();
      return id.length > 0 && !isPullRequestWatchBackgroundTaskId(id);
    }) ?? false;

  if (
    (pendingIds && pendingIds.length > 0) ||
    (pendingRequestCount !== undefined && pendingRequestCount > 0)
  ) {
    return "waiting_for_approval";
  }

  const status = threadStatus ?? latestRunStatus ?? undefined;
  switch (status) {
    case "running":
    case "starting":
    case "preparing":
    case "queued":
    case "pending":
    case "waiting":
      return "working";
    case "failed":
    case "rolled_back":
      return "failed";
    case "interrupted":
    case "cancelled":
      return "stopped";
    case "completed":
      return hasPendingBackgroundWork ? "working" : "finished";
    case "idle":
      if (latestRunStatus === "failed" || latestRunStatus === "rolled_back") {
        return "failed";
      }
      if (latestRunStatus === "interrupted" || latestRunStatus === "cancelled") {
        return "stopped";
      }
      if (hasPendingBackgroundWork) {
        return "working";
      }
      if (latestRunStatus === "completed" || input.settled === true) {
        return "finished";
      }
      return activeRunId ? "working" : "finished";
    default:
      if (activeRunId || hasPendingBackgroundWork) return "working";
      if (input.settled === true) return "finished";
      return "working";
  }
}

/** Longest text taken from a child task's comment or checkpoint field in a handback (#BIT-141). */
export const T3_HANDBACK_TEXT_MAX = 4000;
/** Most checklist items listed in a handback; the rest are only counted (#BIT-141). */
export const T3_HANDBACK_CHECKLIST_MAX = 30;

function truncateText(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}

/**
 * Formats pending interactive T3 questions into the text stored on `task.needsHuman` (#BIT-255),
 * returning `undefined` when there are no questions.
 */
export function formatT3PendingQuestionsNeedsHuman(
  questions: readonly T3PendingQuestion[],
): string | undefined {
  const lines: string[] = [];
  for (const item of questions) {
    const question = item.question.trim();
    if (!question) continue;
    const header = item.header?.trim();
    lines.push(header ? `${header}: ${question}` : question);
  }
  if (lines.length === 0) return undefined;
  return truncateText(lines.join("\n"), NEEDS_HUMAN_MAX);
}

/** The comment Bitig records on an umbrella task when its session starts a child session (#BIT-141). */
export function buildT3SubagentStartedComment(input: {
  readonly childLabel: string;
  readonly childTitle: string;
  readonly link?: string | undefined;
}): string {
  const thread = input.link ? ` ([T3 thread](${input.link}))` : "";
  return (
    `Started child task #${input.childLabel} "${input.childTitle}" in a separate T3 session${thread}. ` +
    "This session waits until that task is done, then Bitig resumes it with the child's completion context."
  );
}

export interface T3SubagentHandbackInput {
  /** Ticket code (or quoted title) of the umbrella task. */
  readonly parentLabel: string;
  /** Ticket code (or ID) of the child task. */
  readonly childLabel: string;
  readonly child: Task;
  /** The child's latest checkpoint, when it saved one. */
  readonly checkpoint?: Checkpoint | undefined;
  /** The child's latest agent comment, usually its final report. */
  readonly finalComment?: Comment | undefined;
  /** Reported git metadata from the child run (#BIT-189). */
  readonly gitMetadata?: T3GitMetadata | undefined;
  /** Declared path globs (`touches`) from the child task's run profile (#BIT-190). */
  readonly declaredTouches?: readonly string[] | undefined;
  /** Actual modified file paths that left the child's declared `touches` (#BIT-190). */
  readonly outOfBoundsPaths?: readonly string[] | undefined;
}

function formatChildGitHandbackLines(git: T3GitMetadata | undefined): string[] {
  if (!git) return [];
  const lines: string[] = [];
  if (git.branch) {
    lines.push(`- Branch: \`${git.branch}\``);
  }
  if (git.headSha) {
    lines.push(`- Head commit: \`${git.headSha}\``);
  }
  if (git.worktreePath) {
    lines.push(`- Worktree: \`${git.worktreePath}\``);
  }
  if (git.diffStat) {
    lines.push(
      `- Diff stat: ${String(git.diffStat.filesChanged)} files changed (+${String(git.diffStat.insertions)} / -${String(git.diffStat.deletions)})`,
    );
  }
  if (git.pullRequestUrls && git.pullRequestUrls.length > 0) {
    lines.push(`- Pull requests: ${git.pullRequestUrls.join(", ")}`);
  }
  return lines;
}

/** The child task's completion context: status, git state, out-of-bounds warning, checklist, latest checkpoint, and final agent comment. */
function buildT3SubagentContext(
  input: T3SubagentHandbackInput,
  extraLines: readonly string[] = [],
): string {
  const { child } = input;
  const lines: string[] = [
    `- Task: #${input.childLabel} "${child.title}"`,
    `- Status: ${child.status}`,
    ...extraLines,
    ...formatChildGitHandbackLines(input.gitMetadata),
  ];

  if (input.outOfBoundsPaths && input.outOfBoundsPaths.length > 0) {
    const declaredInfo =
      input.declaredTouches && input.declaredTouches.length > 0
        ? ` (declared touches: ${input.declaredTouches.map((p) => `\`${p}\``).join(", ")})`
        : "";
    lines.push(
      `- Warning — left declared paths${declaredInfo}: ${input.outOfBoundsPaths.map((p) => `\`${p}\``).join(", ")} — merge with care`,
    );
  }

  const checklist = child.checklist ?? [];
  if (checklist.length > 0) {
    const done = checklist.filter((item) => item.done).length;
    lines.push(`- Checklist: ${String(done)}/${String(checklist.length)} done`);
    for (const item of checklist.slice(0, T3_HANDBACK_CHECKLIST_MAX)) {
      lines.push(`  - [${item.done ? "x" : " "}] ${item.text}`);
    }
    const hidden = checklist.length - T3_HANDBACK_CHECKLIST_MAX;
    if (hidden > 0) {
      lines.push(`  - \u2026and ${String(hidden)} more`);
    }
  }

  const snapshot = input.checkpoint?.stateSnapshot;
  if (snapshot) {
    lines.push(`- Latest checkpoint (step ${String(input.checkpoint.stepIndex)}): ${truncateText(snapshot.summary, T3_HANDBACK_TEXT_MAX)}`);
    if (snapshot.modifiedArtifacts.length > 0) {
      lines.push(`  - Modified: ${truncateText(snapshot.modifiedArtifacts.join(", "), T3_HANDBACK_TEXT_MAX)}`);
    }
    if (snapshot.decisionsMade.length > 0) {
      lines.push(`  - Decisions: ${truncateText(snapshot.decisionsMade.join("; "), T3_HANDBACK_TEXT_MAX)}`);
    }
  }

  const sections = [lines.join("\n")];
  if (input.finalComment) {
    const who = input.finalComment.author ?? input.finalComment.authorType;
    sections.push(`Final comment from ${who}:\n\n${truncateText(input.finalComment.body, T3_HANDBACK_TEXT_MAX)}`);
  }
  return sections.join("\n\n");
}

/** The comment recorded on the umbrella task when a child task is completed (#BIT-141). */
export function buildT3SubagentCompletedComment(input: T3SubagentHandbackInput): string {
  return truncateText(
    `Child task #${input.childLabel} is ${input.child.status}. Resuming this session.\n\n${buildT3SubagentContext(input)}`,
    COMMENT_BODY_MAX,
  );
}

/** The prompt sent to the umbrella task's T3 thread when a child task is completed (#BIT-141, #BIT-190). */
export function buildT3SubagentCompletedPrompt(input: T3SubagentHandbackInput): string {
  return truncateText(
    [
      `Child task ${input.childLabel} that you started from ${input.parentLabel} is ${input.child.status}.`,
      "",
      buildT3SubagentContext(input),
      "",
      `Continue ${input.parentLabel}: call \`get_task({ id: "${input.parentLabel}" })\` and \`resume_from_checkpoint({ taskId: "${input.parentLabel}" })\`, merge ${input.childLabel}'s branch into ${input.parentLabel}'s integration branch (merging with care if ${input.childLabel} left its declared paths, resolving conflicts, running \`make check\`, calling \`report_child_merge({ parentTaskId: "${input.parentLabel}", childTaskId: "${input.childLabel}", mergedSha: "<sha>" })\`, and removing ${input.childLabel}'s worktree and branch; or setting \`needsHuman\` on ${input.parentLabel} if a conflict cannot be resolved safely or \`make check\` fails), then move on to the next related task or finish the umbrella task.`,
    ].join("\n"),
    COMMENT_BODY_MAX,
  );
}

export interface T3SubagentEndedInput extends T3SubagentHandbackInput {
  /** The child session's end state: it failed, was stopped, or paused for human input before the task was done. */
  readonly state: "failed" | "stopped" | "needs_human";
  readonly stopReason?: string | undefined;
}

function describeEndedChild(input: T3SubagentEndedInput): string {
  if (input.state === "needs_human") {
    const what = input.child.needsHuman ?? input.stopReason;
    const reason = what ? ` Needs human: ${truncateText(what, T3_STOP_REASON_MAX)}` : "";
    return `Child task #${input.childLabel} is waiting on a person (needs_human) before the task was done.${reason}`;
  }
  const reason = input.stopReason ? ` Reason: ${truncateText(input.stopReason, T3_STOP_REASON_MAX)}` : "";
  return `The T3 session of child task #${input.childLabel} ${input.state} before the task was done.${reason}`;
}

/** The comment recorded on the umbrella task when a child session fails, stops, or sets needsHuman (#BIT-141, #BIT-189). */
export function buildT3SubagentEndedComment(input: T3SubagentEndedInput): string {
  const extra =
    input.state === "needs_human" && input.child.needsHuman
      ? [`- Needs human: ${truncateText(input.child.needsHuman, T3_STOP_REASON_MAX)}`]
      : [];
  return truncateText(
    `${describeEndedChild(input)} This session no longer waits for it.\n\n${buildT3SubagentContext(input, extra)}`,
    COMMENT_BODY_MAX,
  );
}

/** The prompt sent to the umbrella task's T3 thread when a child session fails, stops, or sets needsHuman (#BIT-141, #BIT-189). */
export function buildT3SubagentEndedPrompt(input: T3SubagentEndedInput): string {
  const extra =
    input.state === "needs_human" && input.child.needsHuman
      ? [`- Needs human: ${truncateText(input.child.needsHuman, T3_STOP_REASON_MAX)}`]
      : [];
  return truncateText(
    [
      `${describeEndedChild(input)} You started it from ${input.parentLabel}.`,
      "",
      buildT3SubagentContext(input, extra),
      "",
      `Decide how ${input.parentLabel} continues: restart the child with \`start_t3_thread({ taskId: "${input.childLabel}", parentTaskId: "${input.parentLabel}" })\`, move on to another related task, or ask a person through a comment and \`needsHuman\` on ${input.parentLabel}.`,
    ].join("\n"),
    COMMENT_BODY_MAX,
  );
}

export interface T3SubagentBatchHandbackChildItem extends Omit<T3SubagentHandbackInput, "parentLabel"> {
  readonly state: "done" | "failed" | "stopped" | "needs_human";
  readonly stopReason?: string | undefined;
}

export interface T3SubagentBatchHandbackInput {
  readonly parentLabel: string;
  readonly children: readonly T3SubagentBatchHandbackChildItem[];
}

function buildBatchChildSection(
  parentLabel: string,
  item: T3SubagentBatchHandbackChildItem,
): string {
  const extra: string[] = [`- Result: ${item.state}`];
  if (item.state === "needs_human" && item.child.needsHuman) {
    extra.push(`- Needs human: ${truncateText(item.child.needsHuman, T3_STOP_REASON_MAX)}`);
  } else if ((item.state === "failed" || item.state === "stopped") && item.stopReason) {
    extra.push(`- Stop reason: ${truncateText(item.stopReason, T3_STOP_REASON_MAX)}`);
  }
  const context = buildT3SubagentContext({ ...item, parentLabel }, extra);
  return [`### #${item.childLabel}: ${item.child.title} (${item.state})`, "", context].join("\n");
}

/**
 * Builds the comment recorded on the umbrella task when all running child tasks in a batch have
 * ended (#BIT-189). For a single-child batch, delegates to the single-child builders so existing
 * single-child wording is unchanged.
 */
export function buildT3SubagentBatchHandbackComment(input: T3SubagentBatchHandbackInput): string {
  if (input.children.length === 1) {
    const only = input.children[0];
    if (only) {
      if (only.state === "done") {
        return buildT3SubagentCompletedComment({ ...only, parentLabel: input.parentLabel });
      }
      return buildT3SubagentEndedComment({
        ...only,
        parentLabel: input.parentLabel,
        state: only.state,
        stopReason: only.stopReason,
      });
    }
  }
  const summaryParts = input.children.map((c) => `#${c.childLabel} (${c.state})`);
  const header = `Child batch (${String(input.children.length)} tasks: ${summaryParts.join(", ")}) has ended. Resuming this session.`;
  const sections = input.children.map((c) => buildBatchChildSection(input.parentLabel, c));
  return truncateText([header, "", ...sections].join("\n\n"), COMMENT_BODY_MAX);
}

/**
 * Builds the resume prompt sent to the umbrella task's T3 thread when all running child tasks in
 * a batch have ended (#BIT-189, #BIT-190). For a single-child batch, delegates to the single-child builders
 * so existing single-child wording is unchanged.
 */
export function buildT3SubagentBatchHandbackPrompt(input: T3SubagentBatchHandbackInput): string {
  if (input.children.length === 1) {
    const only = input.children[0];
    if (only) {
      if (only.state === "done") {
        return buildT3SubagentCompletedPrompt({ ...only, parentLabel: input.parentLabel });
      }
      return buildT3SubagentEndedPrompt({
        ...only,
        parentLabel: input.parentLabel,
        state: only.state,
        stopReason: only.stopReason,
      });
    }
  }
  const summaryParts = input.children.map((c) => `${c.childLabel} (${c.state})`);
  const header = `All ${String(input.children.length)} child tasks in the batch you started from ${input.parentLabel} have ended: ${summaryParts.join(", ")}.`;
  const sections = input.children.map((c) => buildBatchChildSection(input.parentLabel, c));
  const footer = `Continue ${input.parentLabel}: call \`get_task({ id: "${input.parentLabel}" })\` and \`resume_from_checkpoint({ taskId: "${input.parentLabel}" })\`, review each child's result, branch, head commit, and diff stat above, merge each finished child branch into ${input.parentLabel}'s integration branch in task \`order\` (merging with care any child flagged for leaving its declared paths, resolving conflicts, running \`make check\`, calling \`report_child_merge({ parentTaskId: "${input.parentLabel}", childTaskId: "<child-code>", mergedSha: "<sha>" })\`, and removing that child's worktree and branch; or setting \`needsHuman\` on ${input.parentLabel} if a conflict cannot be resolved safely or \`make check\` fails), report updated git metadata on ${input.parentLabel}, then start the next batch with \`start_ready_children({ parentTaskId: "${input.parentLabel}" })\`, retry or escalate any failed/stopped/needs_human child, or open one pull request from ${input.parentLabel}'s integration branch and finish ${input.parentLabel}.`;
  return truncateText([header, "", ...sections, "", footer].join("\n\n"), COMMENT_BODY_MAX);
}
