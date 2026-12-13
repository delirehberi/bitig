/**
 * Callback and input types behind the optional host integrations of the Bitig MCP tools.
 */
import type {
  AgentRun,
  AgentRunChild,
  CreateTaskInput,
  HierarchyMode,
  LegacyHierarchyInventoryResponse,
  OperationOptions,
  ReportChildMergeInput,
  ReportT3GitMetadataInput,
  ResolvedRunSelection,
  RunLevel,
  RunLevelKey,
  RunProfileSource,
  T3ModelSelection,
  TaskHandoff,
  T3ModelSelectionOption,
  T3ProjectMapping,
  T3WorkspaceStrategy,
  Task,
  TaskRunProfile,
} from "@bitig/core";
import type { HandoffTask } from "./handoff-tools";
import type { RegisterUmbrellaSyncOptions } from "./options-umbrella-sync";
import type { RecordRunMilestones, ReportChecks, RequestApproval } from "./run-tools";

interface StartT3ThreadToolInput {
  readonly taskId: string;
  readonly workspaceStrategy?: T3WorkspaceStrategy | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly options?: readonly T3ModelSelectionOption[] | undefined;
  readonly level?: string | undefined;
  readonly actor?: string | undefined;
  /** Resolved ID of the umbrella task whose session starts this task as a child session (#BIT-141). */
  readonly parentTaskId?: string | undefined;
}

interface StartT3ThreadToolResult {
  readonly run: AgentRun;
  readonly task: Task;
  readonly code?: string | undefined;
}

interface StartReadyChildrenToolInput {
  readonly parentTaskId: string;
  readonly max?: number | undefined;
  readonly actor?: string | undefined;
}

interface StartReadyChildrenStartedItem {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly threadId: string;
  readonly link?: string | undefined;
  readonly state: AgentRun["state"];
  readonly queued: boolean;
  readonly workspaceStrategy: T3WorkspaceStrategy;
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly level?: string | undefined;
}

interface StartReadyChildrenSkippedItem {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly reason: string;
  readonly detail: string;
  readonly blockingTaskId?: string | undefined;
  readonly blockingTaskCode?: string | undefined;
  readonly overlappingPath?: string | undefined;
}

interface StartReadyChildrenToolResult {
  readonly started: readonly StartReadyChildrenStartedItem[];
  readonly skipped: readonly StartReadyChildrenSkippedItem[];
}

interface RegisterProjectHostFolderToolInput {
  readonly projectId: string;
  readonly workspaceRoot: string;
  readonly hostId?: string | undefined;
}

export interface RegisterProjectHostFolderToolResult {
  readonly mapping: T3ProjectMapping;
  readonly created: boolean;
}

interface UnregisterProjectHostFolderToolInput {
  readonly projectId: string;
  readonly force?: boolean | undefined;
}

interface UnregisterProjectHostFolderToolResult {
  readonly unregistered: boolean;
}

interface SaveMcpTaskRunProfileInput {
  readonly taskId: string;
  readonly level?: string | null | undefined;
  readonly effort?: string | null | undefined;
  readonly selection?: T3ModelSelection | null | undefined;
  readonly touches?: readonly string[] | null | undefined;
  readonly parallelSafe?: boolean | null | undefined;
  readonly reason?: string | null | undefined;
  readonly source: RunProfileSource;
  readonly actor?: string | undefined;
}

interface McpRunProfileSuggestion {
  readonly level: RunLevelKey;
  readonly effort?: string | undefined;
  readonly touches: readonly string[];
  readonly parallelSafe: boolean;
  readonly reason: string;
  readonly confidence: number;
}

/** Why the router gave no suggestion (#BIT-208). Mirrors the worker's `RunProfileSuggestionFailure`. */
interface McpRunProfileSuggestionFailure {
  readonly reason: string;
  readonly status?: number;
  readonly field?: string;
  readonly confidence?: number;
}

interface SuggestMcpTaskRunProfileResult {
  readonly profile: TaskRunProfile | null;
  readonly resolved: ResolvedRunSelection;
  readonly suggestion: McpRunProfileSuggestion | null;
  readonly suggestionFailure: McpRunProfileSuggestionFailure | null;
  readonly stored: boolean;
  readonly routerEnabled: boolean;
  readonly nextLevelUp?: RunLevel | undefined;
}

/** Input for `plan_work_queue`. Returns the plan preview with no writes (#BIT-204). */
interface PlanWorkQueueToolInput {
  readonly prompt: string;
  readonly items?: readonly string[] | undefined;
}

/** Input for `queue_tasks`. The worker attributes the queue to the caller and never approves tasks (#BIT-204). */
interface QueueWorkTasksToolInput {
  readonly prompt: string;
  readonly items: readonly string[];
}

/** Input for `list_work_queues` (#BIT-204). */
interface ListWorkQueuesToolInput {
  readonly includeClosed: boolean;
}

export interface RegisterBitigToolsOptions extends RegisterUmbrellaSyncOptions {
  /**
   * Optional replacement for `storage.saveTask` on `add_task`, so the worker can route a new task to a
   * role before it is saved (#BIT-236).
   */
  readonly createTask?: ((input: CreateTaskInput, opts: OperationOptions) => Promise<Task>) | undefined;
  /** Saves a role run's handoff packet (#BIT-235); omit to leave `handoff_task` unregistered. */
  readonly handoffTask?: HandoffTask | undefined;
  /** The task's handoff history, shown by `get_task`. */
  readonly getTaskHandoffs?: ((taskId: string) => Promise<TaskHandoff[]>) | undefined;
  /**
   * Optional callback to save timeline milestones of a task's run after a plan, checkpoint or
   * needsHuman change (#BIT-285). It must report its own failures rather than throw.
   */
  readonly recordRunMilestones?: RecordRunMilestones | undefined;
  /** Optional callback behind `report_checks` (#BIT-285). */
  readonly reportChecks?: ReportChecks | undefined;
  /** Optional callback behind `request_approval` (#BIT-288). */
  readonly requestApproval?: RequestApproval | undefined;
  readonly reportT3GitMetadata?:
    ((input: ReportT3GitMetadataInput, signal: AbortSignal) => Promise<AgentRun>) | undefined;
  /**
   * Optional callback to record that an umbrella session merged a finished child task's branch (#BIT-190).
   */
  readonly reportChildMerge?:
    ((input: ReportChildMergeInput, signal: AbortSignal) => Promise<AgentRunChild>) | undefined;
  /**
   * Optional request-scoped fallback actor name (e.g. the managed MCP token's label)
   * used when neither agent headers nor the current request's clientInfo name is present.
   */
  readonly fallbackActor?: string | (() => string | undefined) | undefined;
  /**
   * Optional callback to launch a task in a connected T3 Code host.
   */
  readonly startT3Thread?: ((input: StartT3ThreadToolInput) => Promise<StartT3ThreadToolResult>) | undefined;
  /**
   * Optional callback to pick and launch the next batch of parallel-safe child tasks for an umbrella task (#BIT-189).
   */
  readonly startReadyChildren?:
    ((input: StartReadyChildrenToolInput) => Promise<StartReadyChildrenToolResult>) | undefined;
  /**
   * Optional callback to register an existing folder on a connected T3 Code host and save the
   * host-bound project mapping (#BIT-151).
   */
  readonly registerProjectHostFolder?:
    ((input: RegisterProjectHostFolderToolInput) => Promise<RegisterProjectHostFolderToolResult>) | undefined;
  /**
   * Optional callback to detach a project from its connected T3 Code host without touching host files (#BIT-151).
   */
  readonly unregisterProjectHostFolder?:
    ((input: UnregisterProjectHostFolderToolInput) => Promise<UnregisterProjectHostFolderToolResult>) | undefined;
  /**
   * Optional callback run after `complete_task`, or `update_task` with status `done` or `archived`,
   * e.g. to resume an umbrella task's T3 session waiting on this task (#BIT-141, #BIT-189). It must report its
   * own failures rather than throw: the task has already changed by the time it runs.
   */
  readonly onTaskFinished?: ((task: Task) => Promise<void>) | undefined;
  /**
   * Optional callback run after `update_task` sets a non-empty `needsHuman` on a task (#BIT-189),
   * so an umbrella task waiting on a child batch records the child as `needs_human` and resumes
   * once all running siblings end.
   */
  readonly onTaskNeedsHuman?: ((task: Task) => Promise<void>) | undefined;
  /**
   * Optional callback run after `update_task` clears `needsHuman` (`needsHuman: null`) on a task
   * that previously had `needsHuman` set (#BIT-337), so an umbrella parent can clear its own
   * `needsHuman` and restore waiting state once no other open child needs a person.
   */
  readonly onTaskNeedsHumanResolved?: ((task: Task) => Promise<void>) | undefined;
  /**
   * Optional lookup returning the umbrella parent task ID recorded on `taskId`'s T3 run (#BIT-141),
   * only when legacy parent-dependency exemption applies (#BIT-195).
   */
  readonly getUmbrellaParentTaskId?: ((taskId: string) => Promise<string | undefined>) | undefined;
  /**
   * Configured hierarchy mode for the server (`"explicit"` or `"legacy"`, #BIT-195).
   */
  readonly hierarchyMode?: HierarchyMode | undefined;
  /**
   * Optional lookup returning whether `parentTaskId`'s active run is operating in legacy mode (#BIT-195).
   */
  readonly isLegacyHierarchyParent?: ((parentTaskId: string) => Promise<boolean>) | undefined;
  /**
   * Optional guard rejecting reparent/delete mutations that would disrupt an active delegation run (#BIT-195).
   */
  readonly assertHierarchyMutationAllowed?:
    ((input: { readonly action: "reparent" | "delete"; readonly taskId: string }) => Promise<void>) | undefined;
  /**
   * Optional callback returning the read-only legacy hierarchy inventory (including D1 run ancestry, #BIT-195).
   */
  readonly listLegacyHierarchyInventory?:
    ((input: { readonly projectId?: string | undefined }) => Promise<LegacyHierarchyInventoryResponse>) | undefined;
  /**
   * Optional callback returning the organisation's ordered list of run levels (#BIT-186).
   */
  readonly listRunLevels?: (() => Promise<readonly RunLevel[]>) | undefined;
  /**
   * Optional callback returning a task's stored run profile and resolved model selection (#BIT-186).
   */
  readonly getTaskRunProfileWithSelection?:
    | ((taskId: string) => Promise<{
        readonly profile: TaskRunProfile | null;
        readonly resolved: ResolvedRunSelection;
        readonly nextLevelUp?: RunLevel | undefined;
      }>)
    | undefined;
  readonly resolveTaskRunProfile?:
    | ((taskId: string) => Promise<{
        readonly profile: TaskRunProfile | null;
        readonly resolved: ResolvedRunSelection;
        readonly nextLevelUp?: RunLevel | undefined;
      }>)
    | undefined;
  /**
   * Optional callback persisting a task's run profile (#BIT-186).
   */
  readonly saveTaskRunProfile?: ((input: SaveMcpTaskRunProfileInput) => Promise<TaskRunProfile | null>) | undefined;
  /**
   * Optional callback invoking the organisation's AI router to suggest a run profile for `taskId` (#BIT-187).
   */
  readonly suggestTaskRunProfile?:
    | ((input: {
        readonly taskId: string;
        readonly actor?: string | undefined;
        readonly signal?: AbortSignal | undefined;
      }) => Promise<SuggestMcpTaskRunProfileResult>)
    | undefined;
  /**
   * Optional callback returning the read-only work queue plan for a prompt (#BIT-204).
   * Makes no writes (does not route or save task profiles).
   */
  readonly planWorkQueue?: ((input: PlanWorkQueueToolInput) => Promise<unknown>) | undefined;
  /**
   * Optional callback queueing the listed tasks (#BIT-204). Returns the worker's queue result as JSON.
   * Approvals are never passed, so tasks pending approval stay out of the queue.
   */
  readonly queueWorkTasks?: ((input: QueueWorkTasksToolInput) => Promise<unknown>) | undefined;
  /**
   * Optional callback listing work queues and their entries (#BIT-204).
   */
  readonly listWorkQueues?: ((input: ListWorkQueuesToolInput) => Promise<unknown>) | undefined;
}
