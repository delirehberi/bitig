/**
 * Registration of Bitig MCP tools onto an McpServer instance.
 */
import {
  AttachmentNameSchema,
  ChecklistSchema,
  CommentAuthorSchema,
  CommentAuthorTypeSchema,
  CommentBodySchema,
  CreateHostBoundProjectInputSchema,
  CreateTaskInputSchema,
  CreateWebhookInputSchema,
  DEFAULT_HIERARCHY_MODE,
  DEFAULT_RUN_LEVELS,
  DueDateSchema,
  HostFolderPathSchema,
  IdSchema,
  NeedsHumanSchema,
  RoleTemplateIdSchema,
  SourceThreadIdSchema,
  NotFoundError,
  ProjectKeySchema,
  ProjectKindSchema,
  ProjectNameSchema,
  ProjectResourcesSchema,
  ReportChildMergeInputSchema,
  type ReportChildMergeInput,
  ReportT3GitMetadataInputSchema,
  type ReportT3GitMetadataInput,
  RunLevelKeySchema,
  RunProfileEffortSchema,
  RunProfileReasonSchema,
  RunProfileTouchesSchema,
  SaveCheckpointInputSchema,
  StorageError,
  T3HostIdSchema,
  T3ModelSelectionOptionsSchema,
  T3ModelSelectionSchema,
  T3WorkspaceStrategySchema,
  TASK_ACTOR_MAX,
  TaskOrderSchema,
  TaskPrioritySchema,
  TaskRunProfileSchema,
  TaskStatusSchema,
  TaskTitleSchema,
  UpdateHostBoundProjectInputSchema,
  ValidationError,
  WebhookMappingSchema,
  WebhookNameSchema,
  WebhookProviderSchema,
  backfillTicketCodes,
  blockingTasks,
  buildExecutionContext,
  buildLegacyHierarchyInventory,
  buildMentionIndex,
  buildProjectWorkContext,
  canOverwriteRunProfile,
  checkpointMilestone,
  checkNewTaskStatus,
  checkStatusChange,
  decodeBase64,
  decodeUtf8,
  dependencyLinks,
  encodeBase64,
  findBlockingTasks,
  hierarchyLinks,
  isPendingFeedbackTask,
  isTextAttachmentMimeType,
  planMilestones,
  resolveProjectRef,
  resolveRunSelection,
  resolveTaskRef,
  resolveTaskRefs,
  selectProjectWork,
  stripAttachmentData,
  withTaskCodes,
  type AgentRun,
  type AgentRunChild,
  type CreateTaskInput,
  type HierarchyMode,
  type LegacyHierarchyInventoryResponse,
  type OperationOptions,
  type ResolvedRunSelection,
  type RunLevel,
  type RunLevelKey,
  type RunProfileSource,
  type StorageProvider,
  type T3ModelSelection,
  type T3ModelSelectionOption,
  type T3ProjectMapping,
  type T3WorkspaceStrategy,
  type Task,
  type TaskRunProfile,
  type TaskWithCode,
  MAX_WORK_QUEUE_ITEMS,
  WORK_QUEUE_PROMPT_MAX,
} from "@bitig/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatErrorResult, formatSuccessResult } from "./errors";
import { registerPlanTools } from "./plan-tools";
import { registerRunTools, type RecordRunMilestones, type ReportChecks, type RequestApproval } from "./run-tools";
import { serializeProjectLink } from "./project-link";
import { registerHandoffTool, type HandoffTask } from "./handoff-tools";
import type { TaskHandoff } from "@bitig/core";

const RESOURCES_DESCRIPTION =
  "Links to outside resources in order, each { type, label, url }. type is repository, issue_tracker, design, documentation or other; url must be http(s). To add, edit or remove a link, send the full edited list.";

const CHECKLIST_DESCRIPTION =
  "Subtasks in order, each { text, done }. To check, rename, reorder, add or remove an item, send the full edited list.";

const NEEDS_HUMAN_DESCRIPTION =
  "Set when the task is blocked on a person: say what you need from them (a decision, an approval, access, an answer). The task then shows as needing a human until it is cleared.";

const TASK_REF = z.string().min(1).describe("Task ID or ticket code, e.g. BIT-12");
const DEPENDS_ON_DESCRIPTION =
  "Tasks this task depends on, as task IDs or ticket codes (e.g. ['BIT-1', 'BIT-2']). It cannot be started or completed until they are done or archived. Set it when breaking work into ordered tasks.";
const SOURCE_THREAD_ID_DESCRIPTION =
  "ID of the Bitig conversation this task is drafted in. Pass it when the conversation prompt gives you one, so the draft shows up there for review.";
const ROLE_ID_DESCRIPTION =
  "Role template ID the task is assigned to. The role's prompt starts the task's T3 thread when it is launched with start_t3_thread.";
const PROJECT_REF = z.string().min(1).describe("Project ID or project key, e.g. BIT");
const KEY_DESCRIPTION =
  "Project key for ticket codes (BIT in BIT-12): 2-10 letters or digits starting with a letter, unique across projects.";
const WEBHOOK_MAPPING_DESCRIPTION =
  "Optional JSON dot-path mappings from incoming payload fields to task fields, e.g. { title: 'issue.fields.summary', description: 'issue.fields.description', priority: 'issue.fields.priority.name', labels: 'issue.fields.labels' }.";

const RUN_PROFILE_DESCRIPTION =
  "Optional run profile for the task: { level, effort, touches, parallelSafe, reason }. Stored with source 'agent' and never overwrites a profile set manually by a person.";

const AgentRunProfileInputSchema = z
  .strictObject({
    level: RunLevelKeySchema.optional().describe(
      "Organisation run level key (call list_run_levels to inspect valid keys), e.g. 'cheap', 'standard', 'strong'",
    ),
    effort: RunProfileEffortSchema.optional().describe(
      "Optional effort value supported by the level's model, e.g. 'low', 'medium', 'high'",
    ),
    selection: T3ModelSelectionSchema.optional().describe(
      "Optional explicit model selection override ({ providerInstanceId, model, options })",
    ),
    touches: RunProfileTouchesSchema.optional().describe(
      "Relative repository path globs this task modifies, e.g. ['packages/core/**']",
    ),
    parallelSafe: z
      .boolean()
      .optional()
      .describe(
        "Whether this task is safe to run in parallel alongside sibling tasks when touched paths do not overlap",
      ),
    reason: RunProfileReasonSchema.optional().describe(
      "Brief explanation for why this level and profile were chosen",
    ),
  })
  .describe(RUN_PROFILE_DESCRIPTION);

const GENERIC_USER_AGENTS =
  /^(?:node(?:-fetch)?|undici|mozilla|curl|fetch|okhttp|axios|python-requests|go-http-client)(?:\/|\s|$)/i;

export interface StartT3ThreadToolInput {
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

export interface StartT3ThreadToolResult {
  readonly run: AgentRun;
  readonly task: Task;
  readonly code?: string | undefined;
}

export interface StartReadyChildrenToolInput {
  readonly parentTaskId: string;
  readonly max?: number | undefined;
  readonly actor?: string | undefined;
}

export interface StartReadyChildrenStartedItem {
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

export interface StartReadyChildrenSkippedItem {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly reason: string;
  readonly detail: string;
  readonly blockingTaskId?: string | undefined;
  readonly blockingTaskCode?: string | undefined;
  readonly overlappingPath?: string | undefined;
}

export interface StartReadyChildrenToolResult {
  readonly started: readonly StartReadyChildrenStartedItem[];
  readonly skipped: readonly StartReadyChildrenSkippedItem[];
}

export interface RegisterProjectHostFolderToolInput {
  readonly projectId: string;
  readonly workspaceRoot: string;
  readonly hostId?: string | undefined;
}

export interface RegisterProjectHostFolderToolResult {
  readonly mapping: T3ProjectMapping;
  readonly created: boolean;
}

export interface UnregisterProjectHostFolderToolInput {
  readonly projectId: string;
  readonly force?: boolean | undefined;
}

export interface UnregisterProjectHostFolderToolResult {
  readonly unregistered: boolean;
}

export interface SaveMcpTaskRunProfileInput {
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

export interface McpRunProfileSuggestion {
  readonly level: RunLevelKey;
  readonly effort?: string | undefined;
  readonly touches: readonly string[];
  readonly parallelSafe: boolean;
  readonly reason: string;
  readonly confidence: number;
}

/** Why the router gave no suggestion (#BIT-208). Mirrors the worker's `RunProfileSuggestionFailure`. */
export type McpRunProfileSuggestionFailure =
  | { readonly reason: string; readonly status?: number; readonly field?: string; readonly confidence?: number };

export interface SuggestMcpTaskRunProfileResult {
  readonly profile: TaskRunProfile | null;
  readonly resolved: ResolvedRunSelection;
  readonly suggestion: McpRunProfileSuggestion | null;
  readonly suggestionFailure: McpRunProfileSuggestionFailure | null;
  readonly stored: boolean;
  readonly routerEnabled: boolean;
  readonly nextLevelUp?: RunLevel | undefined;
}

/** Input for `plan_work_queue`. Returns the plan preview with no writes (#BIT-204). */
export interface PlanWorkQueueToolInput {
  readonly prompt: string;
  readonly items?: readonly string[] | undefined;
}

/** Input for `queue_tasks`. The worker attributes the queue to the caller and never approves tasks (#BIT-204). */
export interface QueueWorkTasksToolInput {
  readonly prompt: string;
  readonly items: readonly string[];
}

/** Input for `list_work_queues` (#BIT-204). */
export interface ListWorkQueuesToolInput {
  readonly includeClosed: boolean;
}

export interface RegisterBitigToolsOptions {
  /**
   * Optional replacement for `storage.saveTask` on `add_task`, so the worker can route a new task to a
   * role before it is saved (#BIT-236).
   */
  readonly createTask?: ((input: CreateTaskInput, opts: OperationOptions) => Promise<Task>) | undefined;
  readonly handoffTask?: HandoffTask | undefined;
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
  readonly reportT3GitMetadata?: ((input: ReportT3GitMetadataInput, signal: AbortSignal) => Promise<AgentRun>) | undefined;
  /**
   * Optional callback to record that an umbrella session merged a finished child task's branch (#BIT-190).
   */
  readonly reportChildMerge?: ((input: ReportChildMergeInput, signal: AbortSignal) => Promise<AgentRunChild>) | undefined;
  /**
   * Optional fallback actor name (or getter) when the MCP transport is stateless
   * and `server.server.getClientVersion()` is not populated on the per-request server instance.
   */
  readonly fallbackActor?: string | (() => string | undefined) | undefined;
  /**
   * Optional callback to launch a task in a connected T3 Code host.
   */
  readonly startT3Thread?: ((input: StartT3ThreadToolInput) => Promise<StartT3ThreadToolResult>) | undefined;
  /**
   * Optional callback to pick and launch the next batch of parallel-safe child tasks for an umbrella task (#BIT-189).
   */
  readonly startReadyChildren?: ((input: StartReadyChildrenToolInput) => Promise<StartReadyChildrenToolResult>) | undefined;
  /**
   * Optional callback to register an existing folder on a connected T3 Code host and save the
   * host-bound project mapping (#BIT-151).
   */
  readonly registerProjectHostFolder?:
    | ((input: RegisterProjectHostFolderToolInput) => Promise<RegisterProjectHostFolderToolResult>)
    | undefined;
  /**
   * Optional callback to detach a project from its connected T3 Code host without touching host files (#BIT-151).
   */
  readonly unregisterProjectHostFolder?:
    | ((input: UnregisterProjectHostFolderToolInput) => Promise<UnregisterProjectHostFolderToolResult>)
    | undefined;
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
    | ((input: { readonly action: "reparent" | "delete"; readonly taskId: string }) => Promise<void>)
    | undefined;
  /**
   * Optional callback returning the read-only legacy hierarchy inventory (including D1 run ancestry, #BIT-195).
   */
  readonly listLegacyHierarchyInventory?:
    | ((input: { readonly projectId?: string | undefined }) => Promise<LegacyHierarchyInventoryResponse>)
    | undefined;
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
  readonly saveTaskRunProfile?:
    | ((input: SaveMcpTaskRunProfileInput) => Promise<TaskRunProfile | null>)
    | undefined;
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

const fallbackRunProfilesByStorage = new WeakMap<StorageProvider, Map<string, TaskRunProfile>>();

function getFallbackRunProfileMap(storage: StorageProvider): Map<string, TaskRunProfile> {
  let map = fallbackRunProfilesByStorage.get(storage);
  if (!map) {
    map = new Map<string, TaskRunProfile>();
    fallbackRunProfilesByStorage.set(storage, map);
  }
  return map;
}

/** Statuses after which `onTaskFinished` runs. */
const FINISHED_STATUSES: ReadonlySet<Task["status"]> = new Set<Task["status"]>(["done", "archived"]);

export interface McpExtraLike {
  readonly requestInfo?:
    | {
        readonly headers?: Record<string, string | string[] | undefined>;
        readonly url?: URL;
      }
    | undefined;
}

function getHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      const str = Array.isArray(value) ? value[0] : value;
      const trimmed = str?.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

function normalizeActor(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, TASK_ACTOR_MAX);
}

export function resolveMcpActor(
  server: McpServer,
  extra?: McpExtraLike,
  fallbackActor?: string | (() => string | undefined),
): string {
  const headers = extra?.requestInfo?.headers;
  const headerActor =
    getHeader(headers, "x-bitig-agent") ??
    getHeader(headers, "x-agent-name") ??
    getHeader(headers, "x-mcp-client-name") ??
    extra?.requestInfo?.url?.searchParams.get("agent") ??
    undefined;
  const normalizedHeader = normalizeActor(headerActor);
  if (normalizedHeader) return normalizedHeader;

  const clientName = normalizeActor(server.server.getClientVersion()?.name);
  if (clientName) return clientName;

  const resolvedFallback = normalizeActor(
    typeof fallbackActor === "function" ? fallbackActor() : fallbackActor,
  );
  if (resolvedFallback) return resolvedFallback;

  const userAgent = getHeader(headers, "user-agent");
  if (userAgent && !GENERIC_USER_AGENTS.test(userAgent)) {
    const token = userAgent.split(/\s+/)[0]?.split("/")[0];
    const normalizedUa = normalizeActor(token);
    if (normalizedUa) return normalizedUa;
  }

  return "mcp";
}

export function registerBitigTools(
  server: McpServer,
  storage: StorageProvider,
  options?: RegisterBitigToolsOptions,
): void {
  const fallbackProfiles = getFallbackRunProfileMap(storage);

  async function getRunLevels(): Promise<readonly RunLevel[]> {
    if (options?.listRunLevels) {
      return await options.listRunLevels();
    }
    return DEFAULT_RUN_LEVELS;
  }

  async function assertValidRunLevelKey(levelKey: string | null | undefined, context: string): Promise<void> {
    if (!levelKey) return;
    const levels = await getRunLevels();
    if (!levels.some((l) => l.key === levelKey)) {
      throw new ValidationError(context, [
        {
          code: "custom",
          path: ["level"],
          message: `Unknown run level "${levelKey}". Valid keys: ${levels.map((l) => l.key).join(", ") || "none"}.`,
          input: levelKey,
        },
      ]);
    }
  }

  async function getRunProfileAndResolved(taskId: string): Promise<{
    readonly profile: TaskRunProfile | null;
    readonly resolved: ResolvedRunSelection;
    readonly nextLevelUp?: RunLevel | undefined;
  }> {
    const resolver = options?.getTaskRunProfileWithSelection ?? options?.resolveTaskRunProfile;
    if (resolver) {
      return await resolver(taskId);
    }
    const profile = fallbackProfiles.get(taskId) ?? null;
    const levels = await getRunLevels();
    const resolved = resolveRunSelection({
      profile,
      levels,
    });
    return { profile, resolved };
  }

  async function saveRunProfileForTask(
    taskId: string,
    input: z.output<typeof AgentRunProfileInputSchema>,
    actor: string,
    context: string,
  ): Promise<TaskRunProfile | null> {
    await assertValidRunLevelKey(input.level, context);
    if (options?.saveTaskRunProfile) {
      return await options.saveTaskRunProfile({
        taskId,
        level: input.level,
        effort: input.effort,
        selection: input.selection,
        touches: input.touches,
        parallelSafe: input.parallelSafe,
        reason: input.reason,
        source: "agent",
        actor,
      });
    }
    const existing = fallbackProfiles.get(taskId);
    if (existing && !canOverwriteRunProfile(existing, "agent")) {
      return existing;
    }
    const next = TaskRunProfileSchema.parse({
      ...(input.level !== undefined
        ? { level: input.level }
        : existing?.level !== undefined
          ? { level: existing.level }
          : {}),
      ...(input.effort !== undefined
        ? { effort: input.effort }
        : existing?.effort !== undefined
          ? { effort: existing.effort }
          : {}),
      ...(input.selection !== undefined
        ? { selection: input.selection }
        : existing?.selection !== undefined
          ? { selection: existing.selection }
          : {}),
      ...(input.touches !== undefined
        ? { touches: input.touches }
        : existing?.touches !== undefined
          ? { touches: existing.touches }
          : {}),
      ...(input.parallelSafe !== undefined
        ? { parallelSafe: input.parallelSafe }
        : existing?.parallelSafe !== undefined
          ? { parallelSafe: existing.parallelSafe }
          : {}),
      source: "agent",
      ...(input.reason !== undefined
        ? { reason: input.reason }
        : existing?.reason !== undefined
          ? { reason: existing.reason }
          : {}),
    });
    fallbackProfiles.set(taskId, next);
    return next;
  }

  /**
   * The task with its ticket code (`code`), which callers can pass wherever a task ID is accepted,
   * and the codes of the unfinished tasks it waits on (`blockedBy`) when there are any.
   */
  async function withCode(task: Task, opts: OperationOptions): Promise<TaskWithCode & { blockedBy?: string[] }> {
    const project = await storage.getProject(task.projectId, opts);
    const coded = withTaskCodes([task], project === null ? [] : [project])[0] ?? task;
    const blockedBy = (await findBlockingTasks(storage, task, opts)).map((t) => t.code ?? t.id);
    return blockedBy.length > 0 ? { ...coded, blockedBy } : coded;
  }

  /**
   * Refuses to start or complete a task a person has not approved yet, or one whose dependencies
   * are unfinished. Agents can neither approve nor override over MCP; an unknown ID falls through
   * so storage reports it as not found.
   */
  async function assertAgentMayMove(
    id: string,
    status: Task["status"],
    context: string,
    opts: OperationOptions,
    dependsOn?: readonly string[] | null,
  ) {
    let effectiveDependsOn = dependsOn;
    const parentTaskId = await options?.getUmbrellaParentTaskId?.(id);
    if (parentTaskId) {
      if (effectiveDependsOn !== undefined) {
        effectiveDependsOn = effectiveDependsOn
          ? effectiveDependsOn.filter((depId) => depId !== parentTaskId)
          : effectiveDependsOn;
      } else {
        const task = await storage.getTask(id, opts);
        if (task?.dependsOn?.includes(parentTaskId)) {
          effectiveDependsOn = task.dependsOn.filter((depId) => depId !== parentTaskId);
        }
      }
    }
    await checkStatusChange(storage, id, status, context, {
      signal: opts.signal,
      requireApproval: true,
      dependsOn: effectiveDependsOn,
    });
  }

  // 1. list_projects
  server.registerTool(
    "list_projects",
    {
      description: "List projects in Bitig storage, optionally filtered by archived status",
      inputSchema: {
        archived: z
          .boolean()
          .optional()
          .describe("false lists only active projects, true lists only archived projects; omit for all"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args, extra) => {
      try {
        const projects = await storage.getProjects({ signal: extra.signal });
        const matching =
          args.archived === undefined
            ? projects
            : projects.filter((project) => (project.archived === true) === args.archived);
        return formatSuccessResult(matching);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 2. create_project
  server.registerTool(
    "create_project",
    {
      description:
        "Create a new project, optionally bound to an existing folder on a selected T3 Code host. Returns project details and the .bitig link content to save in the workspace root.",
      inputSchema: {
        name: ProjectNameSchema,
        description: z.string().optional(),
        kind: ProjectKindSchema.optional(),
        resources: ProjectResourcesSchema.optional().describe(RESOURCES_DESCRIPTION),
        key: ProjectKeySchema.optional().describe(`${KEY_DESCRIPTION} Derived from the name when omitted.`),
        hostId: T3HostIdSchema.optional().describe(
          "Optional ID of the connected T3 Code host to bind the project to when workspaceRoot is provided.",
        ),
        workspaceRoot: HostFolderPathSchema.optional().describe(
          "Existing folder path on the selected T3 host (e.g. /var/www/my-project or ~/www/my-project) to register and link.",
        ),
      },
    },
    async (args, extra) => {
      try {
        const parsed = CreateHostBoundProjectInputSchema.parse(args);
        const { hostId, workspaceRoot, ...projectInput } = parsed;
        if (workspaceRoot !== undefined && !options?.registerProjectHostFolder) {
          throw new Error(
            "T3 host folder registration is not available on this MCP server",
          );
        }
        const project = await storage.createProject(projectInput, { signal: extra.signal });
        let registered: RegisterProjectHostFolderToolResult | undefined;
        if (workspaceRoot !== undefined && options?.registerProjectHostFolder) {
          try {
            registered = await options.registerProjectHostFolder({
              projectId: project.id,
              workspaceRoot,
              hostId,
            });
          } catch (err) {
            await storage.deleteProject(project.id, { signal: extra.signal }).catch(() => undefined);
            throw err;
          }
        }
        const bitigFileContent = serializeProjectLink(project.id);
        return formatSuccessResult({
          ...project,
          ...(registered ? { mapping: registered.mapping, created: registered.created } : {}),
          bitig_file_content: bitigFileContent,
          instructions: "Save bitig_file_content into a '.bitig' file in your project workspace root.",
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 3. update_project
  server.registerTool(
    "update_project",
    {
      description:
        "Update project metadata (name, description, kind, resources, key, archived), or attach/reattach/detach a T3 host folder (workspaceRoot, hostId, force)",
      inputSchema: {
        id: IdSchema,
        name: ProjectNameSchema.optional(),
        description: z.string().optional(),
        kind: ProjectKindSchema.optional(),
        resources: ProjectResourcesSchema.nullable()
          .optional()
          .describe(`${RESOURCES_DESCRIPTION} Replaces the whole list; null or [] removes it.`),
        key: ProjectKeySchema.optional().describe(
          `${KEY_DESCRIPTION} Changing it changes every task's code in the project.`,
        ),
        archived: z
          .boolean()
          .nullable()
          .optional()
          .describe("true archives the project; false or null recovers/unarchives it."),
        hostId: T3HostIdSchema.nullable()
          .optional()
          .describe(
            "Selected T3 host ID when attaching or reattaching workspaceRoot, or null to detach the project from its host.",
          ),
        workspaceRoot: HostFolderPathSchema.nullable()
          .optional()
          .describe(
            "Existing folder path on the selected T3 host to attach/reattach, or null to detach the project from its host without touching host files.",
          ),
        force: z
          .boolean()
          .optional()
          .describe(
            "Pass true when detaching (workspaceRoot: null) to forward force=true to t3_project_delete once Bitig verifies no sessions are active.",
          ),
      },
    },
    async (args, extra) => {
      try {
        const { id, ...rawPatch } = args;
        const parsed = UpdateHostBoundProjectInputSchema.parse(rawPatch);
        const { hostId, workspaceRoot, force, ...projectPatch } = parsed;
        if (workspaceRoot === undefined && hostId === undefined) {
          const project = await storage.updateProject(id, projectPatch, { signal: extra.signal });
          return formatSuccessResult(project);
        }
        const hasProjectPatch = Object.values(projectPatch).some((value) => value !== undefined);
        if (workspaceRoot === null || workspaceRoot === undefined) {
          if (!options?.unregisterProjectHostFolder) {
            throw new Error(
              "T3 host folder registration is not available on this MCP server",
            );
          }
          const detached = await options.unregisterProjectHostFolder({ projectId: id, force });
          const project = hasProjectPatch
            ? await storage.updateProject(id, projectPatch, { signal: extra.signal })
            : await storage.getProject(id, { signal: extra.signal });
          if (!project) {
            throw new NotFoundError("project", id);
          }
          return formatSuccessResult({
            ...project,
            mapping: null,
            unregistered: detached.unregistered,
          });
        }
        if (!options?.registerProjectHostFolder) {
          throw new Error(
            "T3 host folder registration is not available on this MCP server",
          );
        }
        const attached = await options.registerProjectHostFolder({
          projectId: id,
          workspaceRoot,
          hostId: hostId ?? undefined,
        });
        const project = hasProjectPatch
          ? await storage.updateProject(id, projectPatch, { signal: extra.signal })
          : await storage.getProject(id, { signal: extra.signal });
        if (!project) {
          throw new NotFoundError("project", id);
        }
        return formatSuccessResult({
          ...project,
          mapping: attached.mapping,
          created: attached.created,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 4. delete_project
  server.registerTool(
    "delete_project",
    {
      description: "Permanently delete a project and all its tasks",
      annotations: { destructiveHint: true },
      inputSchema: {
        id: IdSchema,
      },
    },
    async (args, extra) => {
      try {
        await storage.deleteProject(args.id, { signal: extra.signal });
        return formatSuccessResult({ success: true, deletedProjectId: args.id });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 5. list_tasks
  server.registerTool(
    "list_tasks",
    {
      description:
        "List tasks with their ticket codes, optionally filtered by project ID or key, to the tasks that need a human, to the tasks awaiting approval, or to blocked tasks. A blocked task lists the codes of its unfinished dependencies in blockedBy and cannot be started or completed until they are done or archived.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        projectId: PROJECT_REF.optional(),
        needsHuman: z
          .boolean()
          .optional()
          .describe("true lists only tasks waiting on a person, false only tasks that are not"),
        pendingApproval: z
          .boolean()
          .optional()
          .describe("true lists only tasks awaiting a person's approval, false only approved tasks"),
        blocked: z
          .boolean()
          .optional()
          .describe("true lists only tasks waiting on unfinished dependencies, false only tasks that are not"),
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const projectId =
          args.projectId === undefined ? undefined : await resolveProjectRef(storage, args.projectId, opts);
        // Every task, since a dependency can live in another project.
        const all = withTaskCodes(await storage.getTasks(undefined, opts), await storage.getProjects(opts));
        const byId = new Map(all.map((task) => [task.id, task]));
        const listed = all
          .filter((task) => projectId === undefined || task.projectId === projectId)
          .map((task) => {
            const blockedBy = blockingTasks(task, byId).map((t) => t.code ?? t.id);
            return blockedBy.length > 0 ? { ...task, blockedBy } : task;
          });
        const matching = listed.filter(
          (task) =>
            (args.pendingApproval === true || !isPendingFeedbackTask(task)) &&
            (args.needsHuman === undefined || (task.needsHuman !== undefined) === args.needsHuman) &&
            (args.pendingApproval === undefined || (task.pendingApproval === true) === args.pendingApproval) &&
            (args.blocked === undefined || ("blockedBy" in task) === args.blocked),
        );
        return formatSuccessResult(matching);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "next_task",
    {
      description:
        "Pick up project work without listing its history. Returns up to three in-progress tasks (latest touch first), three actionable todo tasks (canonical order), overlapping live gate counts, and bounded description, checklist, recent comments and latest checkpoint for the primary ungated task. Archived projects have no actionable work. Text ending in … and omitted counts indicate truncation; use get_task or resume_from_checkpoint for full context. A checkpoint never overrides approval, dependencies or needsHuman.",
      annotations: { readOnlyHint: true },
      inputSchema: { projectId: PROJECT_REF },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const projectId = await resolveProjectRef(storage, args.projectId, opts);
        const project = await storage.getProject(projectId, opts);
        if (project === null) throw new NotFoundError("project", args.projectId);
        const tasks = (await storage.getTasks(undefined, opts)).filter(
          (task) => !isPendingFeedbackTask(task),
        );
        const summary = selectProjectWork(project, tasks);
        const primary = tasks.find((task) => task.id === summary.primary?.id);
        if (primary === undefined) return formatSuccessResult({ ...summary, context: null });
        const [checkpoints, comments] = await Promise.all([
          storage.getCheckpoints(primary.id, opts),
          storage.getComments(primary.id, opts),
        ]);
        return formatSuccessResult({ ...summary, context: buildProjectWorkContext(primary, checkpoints, comments) });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 6. get_task
  server.registerTool(
    "get_task",
    {
      description:
        "Get a task by its ID or ticket code (e.g. BIT-12), with its comments and attachments oldest first, its runProfile and resolved model selection, explicit parent and direct children, the tasks it mentions (#BIT-12 in its description, subtasks or comments) as mentions, the tasks that mention it as mentionedIn, the tasks it depends on as dependsOn, the tasks that depend on it as dependents, and the unfinished ones it waits on as blockedBy",
      annotations: { readOnlyHint: true },
      inputSchema: {
        id: TASK_REF,
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const id = await resolveTaskRef(storage, args.id, opts);
        const task = await storage.getTask(id, opts);
        if (task === null) throw new NotFoundError("task", args.id);
        const [comments, attachments, tasks, projects, runSelection] = await Promise.all([
          storage.getComments(id, opts),
          storage.getAttachments(id, opts).catch((err: unknown) => {
            if (err instanceof StorageError && err.reason === "unsupported") return [];
            throw err;
          }),
          storage.getTasks(undefined, opts),
          storage.getProjects(opts),
          getRunProfileAndResolved(id),
        ]);
        const links = buildMentionIndex(tasks, projects).linksFor(task, comments);
        const dependencies = dependencyLinks(task, tasks, projects);
        const hierarchy = hierarchyLinks(task, tasks, projects);
        return formatSuccessResult({
          ...(await withCode(task, opts)),
          comments,
          attachments,
          ...(options?.getTaskHandoffs ? { handoffs: await options.getTaskHandoffs(id) } : {}),
          ...hierarchy,
          ...links,
          ...dependencies,
          runProfile: runSelection.profile,
          resolvedRunSelection: runSelection.resolved,
          resolvedModel: runSelection.resolved.selection
            ? {
                ...runSelection.resolved.selection,
                source: runSelection.resolved.source,
                ...(runSelection.resolved.levelKey ? { levelKey: runSelection.resolved.levelKey } : {}),
                ...(runSelection.resolved.skippedReason
                  ? { skippedReason: runSelection.resolved.skippedReason }
                  : {}),
              }
            : null,
          ...(runSelection.nextLevelUp ? { nextLevelUp: runSelection.nextLevelUp } : {}),
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 7. add_task
  server.registerTool(
    "add_task",
    {
      description:
        "Add a new task to a project in Backlog (status todo, awaiting approval). The result's code (e.g. BIT-12) names the task from then on. The task cannot be started or completed until a person approves it, nor while any task in dependsOn is unfinished.",
      inputSchema: {
        projectId: PROJECT_REF,
        title: TaskTitleSchema,
        description: z.string().optional(),
        status: z.literal("todo").optional(),
        isPublic: z.boolean().optional(),
        dueDate: DueDateSchema.optional(),
        priority: TaskPrioritySchema.optional(),
        labels: z.array(z.string()).optional(),
        order: TaskOrderSchema.optional(),
        checklist: ChecklistSchema.optional().describe(CHECKLIST_DESCRIPTION),
        needsHuman: NeedsHumanSchema.optional().describe(NEEDS_HUMAN_DESCRIPTION),
        parentId: TASK_REF.optional().describe(
          "Optional explicit same-project parent task ID or ticket code (e.g. BIT-10)",
        ),
        dependsOn: z.array(TASK_REF).optional().describe(DEPENDS_ON_DESCRIPTION),
        runProfile: AgentRunProfileInputSchema.optional(),
        sourceThreadId: SourceThreadIdSchema.optional().describe(SOURCE_THREAD_ID_DESCRIPTION),
        roleId: RoleTemplateIdSchema.optional().describe(ROLE_ID_DESCRIPTION),
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveMcpActor(server, extra, options?.fallbackActor);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const { dependsOn: dependencyRefs, parentId: parentRef, runProfile, ...rest } = args;
        if (runProfile?.level) {
          await assertValidRunLevelKey(runProfile.level, "add_task");
        }
        const projectId = await resolveProjectRef(storage, rest.projectId, opts);
        const parentId = parentRef === undefined ? undefined : await resolveTaskRef(storage, parentRef, opts);
        const dependsOn = dependencyRefs === undefined ? [] : await resolveTaskRefs(storage, dependencyRefs, opts);
        await checkNewTaskStatus(storage, { status: rest.status, dependsOn }, "add_task", opts);
        // Not an input: every task an agent creates waits for a person to approve it.
        const parsed = CreateTaskInputSchema.parse({
          ...rest,
          projectId,
          status: "todo",
          pendingApproval: true,
          ...(parentId !== undefined ? { parentId } : {}),
          ...(dependsOn.length > 0 ? { dependsOn } : {}),
        });
        const task = options?.createTask
          ? await options.createTask(parsed, opts)
          : await storage.saveTask(parsed, opts);
        const savedProfile =
          runProfile !== undefined
            ? await saveRunProfileForTask(task.id, runProfile, actor, "add_task")
            : undefined;
        const coded = await withCode(task, opts);
        return formatSuccessResult(
          savedProfile !== undefined ? { ...coded, runProfile: savedProfile } : coded,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 8. update_task
  server.registerTool(
    "update_task",
    {
      description:
        "Update task fields (set null to clear optional fields). Moving a task to another project gives it a new code there, and is refused while the task has a parent or children. Moving it to in_progress or done is refused while it awaits approval or any task it depends on is unfinished.",
      inputSchema: {
        id: TASK_REF,
        projectId: PROJECT_REF.optional(),
        title: TaskTitleSchema.optional(),
        description: z.string().optional(),
        status: TaskStatusSchema.optional(),
        isPublic: z.boolean().optional(),
        dueDate: DueDateSchema.nullable().optional(),
        priority: TaskPrioritySchema.nullable().optional(),
        labels: z.array(z.string()).nullable().optional(),
        order: TaskOrderSchema.nullable().optional(),
        checklist: ChecklistSchema.nullable()
          .optional()
          .describe(`${CHECKLIST_DESCRIPTION} Replaces the whole list; null or [] removes it.`),
        needsHuman: NeedsHumanSchema.nullable()
          .optional()
          .describe(
            `${NEEDS_HUMAN_DESCRIPTION} null clears it when resolved manually or when a person's comment explicitly states it is resolved.`,
          ),
        parentId: TASK_REF.nullable()
          .optional()
          .describe(
            "Explicit same-project parent task ID or ticket code, or null to detach from current parent.",
          ),
        dependsOn: z
          .array(TASK_REF)
          .nullable()
          .optional()
          .describe(`${DEPENDS_ON_DESCRIPTION} Replaces the whole list; null or [] removes it.`),
        runProfile: AgentRunProfileInputSchema.optional(),
        roleId: RoleTemplateIdSchema.nullable().optional().describe(`${ROLE_ID_DESCRIPTION} null unassigns the role.`),
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveMcpActor(server, extra, options?.fallbackActor);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const {
          id: ref,
          projectId: projectRef,
          parentId: parentRef,
          dependsOn: dependencyRefs,
          runProfile,
          ...rest
        } = args;
        const id = await resolveTaskRef(storage, ref, opts);
        if (runProfile?.level) {
          await assertValidRunLevelKey(runProfile.level, "update_task");
        }
        const parentId =
          parentRef === undefined
            ? undefined
            : parentRef === null
              ? null
              : await resolveTaskRef(storage, parentRef, opts);
        if (parentId !== undefined) {
          const existing = await storage.getTask(id, opts);
          const nextParentId = parentId ?? undefined;
          if (existing && nextParentId !== existing.parentId) {
            await options?.assertHierarchyMutationAllowed?.({ action: "reparent", taskId: id });
          }
        }
        const resolved = dependencyRefs ? await resolveTaskRefs(storage, dependencyRefs, opts) : undefined;
        // An empty list clears dependencies, as null does.
        const dependsOn = dependencyRefs === null || resolved?.length === 0 ? null : resolved;
        if (rest.status !== undefined) await assertAgentMayMove(id, rest.status, "update_task", opts, dependsOn);
        const fields = {
          ...rest,
          ...(parentId !== undefined ? { parentId } : {}),
          ...(dependsOn !== undefined ? { dependsOn } : {}),
        };
        const patch =
          projectRef === undefined ? fields : { ...fields, projectId: await resolveProjectRef(storage, projectRef, opts) };
        const hasTaskPatch = Object.values(patch).some((value) => value !== undefined);
        const taskBefore =
          patch.checklist !== undefined || rest.needsHuman === null ? await storage.getTask(id, opts) : undefined;
        let task: Task;
        if (hasTaskPatch || runProfile === undefined) {
          task = await storage.updateTask(id, patch, opts);
        } else {
          const existing = await storage.getTask(id, opts);
          if (!existing) {
            throw new NotFoundError("task", ref);
          }
          task = existing;
        }
        const savedProfile =
          runProfile !== undefined
            ? await saveRunProfileForTask(task.id, runProfile, actor, "update_task")
            : undefined;
        if (rest.status !== undefined && FINISHED_STATUSES.has(rest.status)) await options?.onTaskFinished?.(task);
        if (typeof rest.needsHuman === "string" && rest.needsHuman.trim().length > 0) {
          await options?.onTaskNeedsHuman?.(task);
        } else if (rest.needsHuman === null && taskBefore?.needsHuman !== undefined && task.needsHuman === undefined) {
          await options?.onTaskNeedsHumanResolved?.(task);
        }
        await options?.recordRunMilestones?.(task.id, [
          ...(patch.checklist !== undefined && taskBefore ? planMilestones(taskBefore.checklist, task.checklist) : []),
          ...(rest.needsHuman ? [{ kind: "blocked" as const, reason: rest.needsHuman }] : []),
        ]);
        const coded = await withCode(task, opts);
        return formatSuccessResult(
          savedProfile !== undefined ? { ...coded, runProfile: savedProfile } : coded,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 8a, 8b. set_plan and set_plan_step
  registerPlanTools({ server, storage, taskRef: TASK_REF, resolveActor: (extra) => resolveMcpActor(server, extra, options?.fallbackActor), withCode, recordRunMilestones: options?.recordRunMilestones });
  registerRunTools({
    server,
    taskRef: TASK_REF,
    reportChecks: options?.reportChecks,
    requestApproval: options?.requestApproval,
  });

  // 9. complete_task
  server.registerTool(
    "complete_task",
    {
      description:
        "Mark a task as completed/done (idempotent). Refused while the task awaits approval or any task it depends on is unfinished.",
      annotations: { idempotentHint: true },
      inputSchema: {
        id: TASK_REF,
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveMcpActor(server, extra, options?.fallbackActor);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const id = await resolveTaskRef(storage, args.id, opts);
        await assertAgentMayMove(id, "done", "complete_task", opts);
        const task = await storage.completeTask(id, opts);
        await options?.onTaskFinished?.(task);
        return formatSuccessResult(await withCode(task, opts));
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 10. delete_task
  server.registerTool(
    "delete_task",
    {
      description:
        "Permanently delete a task by ID or ticket code. Refused while the task still has child tasks or an active delegation run.",
      annotations: { destructiveHint: true },
      inputSchema: {
        id: TASK_REF,
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const id = await resolveTaskRef(storage, args.id, opts);
        await options?.assertHierarchyMutationAllowed?.({ action: "delete", taskId: id });
        await storage.deleteTask(id, opts);
        return formatSuccessResult({ success: true, deletedTaskId: id });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 11. backfill_ticket_codes
  server.registerTool(
    "backfill_ticket_codes",
    {
      description:
        "Give projects created before ticket codes a key and number their tasks, oldest first. Safe to run again; existing codes never change.",
      annotations: { idempotentHint: true },
      inputSchema: {},
    },
    async (_args, extra) => {
      try {
        const result = await backfillTicketCodes(storage, { signal: extra.signal });
        return formatSuccessResult({ keyedProjects: result.projects, numberedTasks: result.tasks });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 12. list_comments
  server.registerTool(
    "list_comments",
    {
      description: "List a task's comments, oldest first",
      annotations: { readOnlyHint: true },
      inputSchema: {
        taskId: TASK_REF,
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        return formatSuccessResult(await storage.getComments(taskId, opts));
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 13. add_comment
  server.registerTool(
    "add_comment",
    {
      description:
        "Add a Markdown comment to a task: context worth keeping for later, a decision, or a question for a person. People answer with comments too.",
      inputSchema: {
        taskId: TASK_REF,
        body: CommentBodySchema,
        author: CommentAuthorSchema.optional().describe("Your name, e.g. claude"),
        authorType: CommentAuthorTypeSchema.optional().describe(
          "agent (the default) or human, when relaying a person's own words",
        ),
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        const comment = await storage.addComment({ ...args, taskId, authorType: args.authorType ?? "agent" }, opts);
        return formatSuccessResult(comment);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 13a. save_checkpoint
  server.registerTool(
    "save_checkpoint",
    {
      description:
        "Save where you are on a task so work can resume after an interruption. One checkpoint per stepIndex: saving a step again overwrites it. It records progress only and never changes the task's status, approval or needsHuman state. Replies with a short confirmation, not the stored snapshot.",
      annotations: { idempotentHint: true },
      inputSchema: {
        ...SaveCheckpointInputSchema.shape,
        taskId: TASK_REF,
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveMcpActor(server, extra, options?.fallbackActor);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        const checkpoint = await storage.saveCheckpoint({ ...args, taskId }, opts);
        await options?.recordRunMilestones?.(taskId, [checkpointMilestone(checkpoint)]);
        return formatSuccessResult({
          success: true,
          taskId: args.taskId,
          checkpointId: checkpoint.id,
          stepIndex: checkpoint.stepIndex,
          status: checkpoint.status,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 13b. resume_from_checkpoint
  server.registerTool(
    "resume_from_checkpoint",
    {
      description:
        "Get what you need to continue a task: its goal, checklist, current approval/needsHuman/dependency gates, a bounded recent history of earlier steps, and the checkpoint to resume from (the latest step, or the given stepIndex). Gates come from live task state, not from the saved snapshot, so check them before acting: you may not start work a person has not approved or that is blocked.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        taskId: TASK_REF,
        stepIndex: SaveCheckpointInputSchema.shape.stepIndex.optional().describe("Resume from this step instead of the latest"),
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const id = await resolveTaskRef(storage, args.taskId, opts);
        const task = await storage.getTask(id, opts);
        if (task === null) throw new NotFoundError("task", args.taskId);
        const [checkpoints, dependencies] = await Promise.all([
          storage.getCheckpoints(id, opts),
          Promise.all((task.dependsOn ?? []).map((dependencyId) => storage.getTask(dependencyId, opts))),
        ]);
        const context = buildExecutionContext(
          task,
          checkpoints,
          dependencies.filter((dependency): dependency is Task => dependency !== null),
          args.stepIndex,
        );
        return formatSuccessResult({ ...context, task: { ...context.task, code: (await withCode(task, opts)).code } });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 14. delete_comment
  server.registerTool(
    "delete_comment",
    {
      description: "Permanently delete a comment by its ID",
      annotations: { destructiveHint: true },
      inputSchema: {
        id: IdSchema,
      },
    },
    async (args, extra) => {
      try {
        await storage.deleteComment(args.id, { signal: extra.signal });
        return formatSuccessResult({ success: true, deletedCommentId: args.id });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 14a. list_attachments
  server.registerTool(
    "list_attachments",
    {
      description: "List a task's file attachments (metadata only), oldest first",
      annotations: { readOnlyHint: true },
      inputSchema: {
        taskId: TASK_REF,
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        return formatSuccessResult(await storage.getAttachments(taskId, opts));
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 14b. get_attachment
  server.registerTool(
    "get_attachment",
    {
      description:
        "Get a file attachment by ID. Returns decoded UTF-8 text in `content` for Markdown/text files (`.md`, `.txt`, `.json`, `.csv`, `.yaml`, `.xml`) and base64-encoded bytes in `data` plus `downloadUrl` for images and binary files.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        id: IdSchema,
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const attachment = await storage.getAttachment(args.id, opts);
        if (attachment === null) throw new NotFoundError("attachment", args.id);
        const meta = stripAttachmentData(attachment);
        if (isTextAttachmentMimeType(meta.mimeType)) {
          return formatSuccessResult({
            ...meta,
            content: decodeUtf8(attachment.data),
          });
        }
        return formatSuccessResult({
          ...meta,
          data: encodeBase64(attachment.data),
          downloadUrl: `/api/attachments/${meta.id}`,
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 14c. add_attachment
  server.registerTool(
    "add_attachment",
    {
      description:
        "Attach a file (Markdown, plain text, JSON, CSV, YAML, XML, PDF, image, or archive) to a task. Pass UTF-8 text in `content` for Markdown/text files, or base64-encoded bytes in `data` for binary files.",
      inputSchema: {
        taskId: TASK_REF,
        name: AttachmentNameSchema.describe("File name with extension, e.g. 'spec.md' or 'screenshot.png'"),
        mimeType: z
          .string()
          .optional()
          .describe("Optional MIME type (inferred from file extension when omitted)"),
        content: z.string().optional().describe("UTF-8 text content for Markdown or text attachments"),
        data: z.string().optional().describe("Base64-encoded file bytes for binary or image attachments"),
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveMcpActor(server, extra, options?.fallbackActor);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        let payload: Uint8Array | string;
        if (args.content !== undefined) {
          payload = args.content;
        } else if (args.data !== undefined) {
          payload = decodeBase64(args.data, "add_attachment");
        } else {
          throw new ValidationError("add_attachment", [
            { code: "custom", path: ["content"], message: "Provide either content (text) or data (base64)", input: undefined },
          ]);
        }
        const attachment = await storage.addAttachment(
          {
            taskId,
            name: args.name,
            ...(args.mimeType !== undefined ? { mimeType: args.mimeType } : {}),
            data: payload,
          },
          opts,
        );
        return formatSuccessResult(attachment);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 14d. delete_attachment
  server.registerTool(
    "delete_attachment",
    {
      description: "Permanently delete a file attachment by its ID",
      annotations: { destructiveHint: true },
      inputSchema: {
        id: IdSchema,
      },
    },
    async (args, extra) => {
      try {
        await storage.deleteAttachment(args.id, { signal: extra.signal });
        return formatSuccessResult({ success: true, deletedAttachmentId: args.id });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 15. list_webhooks
  server.registerTool(
    "list_webhooks",
    {
      description: "List incoming webhooks, optionally filtered by project ID or key",
      annotations: { readOnlyHint: true },
      inputSchema: {
        projectId: PROJECT_REF.optional(),
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const projectId =
          args.projectId === undefined ? undefined : await resolveProjectRef(storage, args.projectId, opts);
        return formatSuccessResult(
          await storage.getWebhooks(projectId === undefined ? undefined : { projectId }, opts),
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 16. create_webhook
  server.registerTool(
    "create_webhook",
    {
      description:
        "Create an incoming webhook endpoint for a project. Returns the webhook including its secret token for POST /webhooks/<token>.",
      inputSchema: {
        projectId: PROJECT_REF,
        name: WebhookNameSchema,
        provider: WebhookProviderSchema.optional().describe("generic (default), sentry, jira, or github"),
        enabled: z.boolean().optional(),
        mapping: WebhookMappingSchema.optional().describe(WEBHOOK_MAPPING_DESCRIPTION),
        defaultPriority: TaskPrioritySchema.optional(),
        defaultLabels: z.array(z.string()).optional(),
        skipPendingFeedback: z
          .boolean()
          .optional()
          .describe("When true, skips pending feedback tasks for this webhook"),
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const projectId = await resolveProjectRef(storage, args.projectId, opts);
        const parsed = CreateWebhookInputSchema.parse({ ...args, projectId });
        const webhook = await storage.createWebhook(parsed, opts);
        return formatSuccessResult(webhook);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 17. update_webhook
  server.registerTool(
    "update_webhook",
    {
      description:
        "Update a webhook's configuration, field mapping, enabled state, or rotate its secret token (regenerateToken: true)",
      inputSchema: {
        id: IdSchema,
        projectId: PROJECT_REF.optional(),
        name: WebhookNameSchema.optional(),
        provider: WebhookProviderSchema.optional(),
        enabled: z.boolean().optional(),
        mapping: WebhookMappingSchema.nullable().optional().describe(WEBHOOK_MAPPING_DESCRIPTION),
        defaultPriority: TaskPrioritySchema.nullable().optional(),
        defaultLabels: z.array(z.string()).nullable().optional(),
        skipPendingFeedback: z
          .boolean()
          .nullable()
          .optional()
          .describe("Set true to skip pending feedback tasks; false or null to clear"),
        regenerateToken: z.boolean().optional().describe("Set true to rotate the secret token"),
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const { id, projectId: projectRef, ...rest } = args;
        const patch =
          projectRef === undefined ? rest : { ...rest, projectId: await resolveProjectRef(storage, projectRef, opts) };
        const webhook = await storage.updateWebhook(id, patch, opts);
        return formatSuccessResult(webhook);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 18. delete_webhook
  server.registerTool(
    "delete_webhook",
    {
      description: "Permanently delete a webhook by its ID",
      annotations: { destructiveHint: true },
      inputSchema: {
        id: IdSchema,
      },
    },
    async (args, extra) => {
      try {
        await storage.deleteWebhook(args.id, { signal: extra.signal });
        return formatSuccessResult({ success: true, deletedWebhookId: args.id });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 19. start_t3_thread & git orchestration tools
  server.registerTool(
    "report_t3_git_metadata",
    {
      description:
        "Record Git metadata for the current task run (branch, headSha, worktreePath, dirty / uncommittedChanges, changedPaths, diffStat, pullRequestUrls). Pass the runId from your launch instructions (or your T3 threadId; omit threadId when you only have runId — never substitute a provider-local thread or conversation ID such as CODEX_THREAD_ID). Umbrella sessions must report clean git metadata (branch, headSha, worktreePath, dirty: false) before starting child tasks. Omitted fields preserve saved values; null clears a field and [] clears PR links or changedPaths. Never guess metadata.",
      inputSchema: ReportT3GitMetadataInputSchema.shape,
    },
    async (args, extra) => {
      try {
        const taskId = await resolveTaskRef(storage, args.taskId, { signal: extra.signal });
        if (!await storage.getTask(taskId, { signal: extra.signal })) throw new NotFoundError("task", taskId);
        if (!options?.reportT3GitMetadata) throw new Error("T3 metadata reporting is not configured on this server");
        const run = await options.reportT3GitMetadata({ ...args, taskId }, extra.signal);
        return formatSuccessResult({ run });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "report_child_merge",
    {
      description:
        "Record that an umbrella task's T3 session merged a finished child task's branch into the umbrella's integration branch (`merged_at` / `merged_sha`). Call this after merging each finished child branch in task order and running `make check`.",
      inputSchema: {
        parentTaskId: TASK_REF.describe(
          "Umbrella task ID or ticket code (e.g. BIT-183) whose integration branch received the merge",
        ),
        childTaskId: TASK_REF.describe(
          "Finished child task ID or ticket code (e.g. BIT-190) whose branch was merged",
        ),
        mergedSha: ReportChildMergeInputSchema.shape.mergedSha.describe(
          "Full or short Git commit SHA on the umbrella integration branch after merging the child branch",
        ),
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const [parentTaskId, childTaskId] = await Promise.all([
          resolveTaskRef(storage, args.parentTaskId, opts),
          resolveTaskRef(storage, args.childTaskId, opts),
        ]);
        const [parentTask, childTask] = await Promise.all([
          storage.getTask(parentTaskId, opts),
          storage.getTask(childTaskId, opts),
        ]);
        if (!parentTask) throw new NotFoundError("task", args.parentTaskId);
        if (!childTask) throw new NotFoundError("task", args.childTaskId);
        if (!options?.reportChildMerge) {
          throw new Error("T3 child merge reporting is not configured on this server");
        }
        const child = await options.reportChildMerge(
          { parentTaskId, childTaskId, mergedSha: args.mergedSha },
          extra.signal,
        );
        return formatSuccessResult({ child });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "start_t3_thread",
    {
      description:
        "Launch a T3 Code thread for a task on the connected T3 host. Refused if the task is archived, has pendingApproval: true, has unfinished dependencies in dependsOn, belongs to an unmapped project, or if no T3 host is connected. Moves the task to in_progress and records the T3 thread link. From an umbrella task's T3 session, pass parentTaskId to start a child task (which must have explicit parentId set to parentTaskId in the same project, use workspaceStrategy 'worktree', branch from the umbrella's reported branch/head with no uncommitted changes, stay under the project's max_parallel_children, and have no path overlap with running siblings): the umbrella session then waits (waiting_subagent), so end your turn; Bitig resumes it once every running child in the batch has ended. Checklist items are steps of a task, never child sessions.",
      inputSchema: {
        taskId: TASK_REF,
        parentTaskId: TASK_REF.optional().describe(
          "Umbrella task whose T3 session starts this task as a child session, as a task ID or ticket code, e.g. TAS-1. It must have an active T3 session and, in explicit hierarchy mode, match the child task's parentId.",
        ),
        workspaceStrategy: T3WorkspaceStrategySchema.optional().describe(
          "Workspace strategy: 'worktree' (default, isolated git worktree; required when parentTaskId is passed) or 'root'",
        ),
        providerInstanceId: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Optional T3 provider instance ID"),
        model: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Optional explicit model slug override to run in T3"),
        options: T3ModelSelectionOptionsSchema.optional().describe(
          "Optional model options (e.g. [{ id: 'effort', value: 'high' }]) when overriding the model",
        ),
        level: RunLevelKeySchema.optional().describe(
          "Optional run level key override (call list_run_levels to inspect valid keys), e.g. 'cheap', 'standard', 'strong'",
        ),
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveMcpActor(server, extra, options?.fallbackActor);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        if (args.level) {
          await assertValidRunLevelKey(args.level, "start_t3_thread");
        }
        const parentTaskId =
          args.parentTaskId === undefined ? undefined : await resolveTaskRef(storage, args.parentTaskId, opts);
        const isLegacyMode =
          options?.hierarchyMode === "legacy" ||
          (parentTaskId !== undefined && (await options?.isLegacyHierarchyParent?.(parentTaskId)) === true);
        const task = parentTaskId !== undefined ? await storage.getTask(taskId, opts) : null;
        if (parentTaskId !== undefined && !isLegacyMode && task && task.parentId !== parentTaskId) {
          const parentTask = await storage.getTask(parentTaskId, opts);
          const parentLabel = parentTask ? ((await withCode(parentTask, opts)).code ?? parentTask.id) : parentTaskId;
          throw new ValidationError("start_t3_thread", [
            {
              code: "custom",
              path: ["parentTaskId"],
              message: `Task ${task.id} must have parentId set to umbrella task ${parentLabel} before launching as a child session.`,
              input: args.parentTaskId,
            },
          ]);
        }
        const dependsOn =
          task && isLegacyMode ? (task.dependsOn ?? []).filter((id) => id !== parentTaskId) : undefined;
        await checkStatusChange(storage, taskId, "in_progress", "start_t3_thread", {
          signal: opts.signal,
          ...(dependsOn ? { dependsOn } : {}),
        });
        if (!options?.startT3Thread) {
          throw new ValidationError("start_t3_thread", [
            {
              code: "custom",
              path: ["t3Connection"],
              message: "T3 integration is not configured on this server",
              input: args.taskId,
            },
          ]);
        }
        const result = await options.startT3Thread({
          taskId,
          workspaceStrategy: args.workspaceStrategy,
          providerInstanceId: args.providerInstanceId,
          model: args.model,
          options: args.options,
          level: args.level,
          actor,
          ...(parentTaskId ? { parentTaskId } : {}),
        });
        return formatSuccessResult({
          run: result.run,
          task: await withCode(result.task, opts),
        });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 19a. start_ready_children
  server.registerTool(
    "start_ready_children",
    {
      description:
        "Pick the next parallel-safe batch of child tasks for an umbrella task (tasks with explicit parentId set to the umbrella in explicit mode), start them in T3 with worktree isolation branching from the umbrella's reported branch/head and their resolved run profiles, and return what started and why the rest were skipped. Refused until the umbrella has reported clean git metadata (branch, headSha, worktreePath, dirty: false). After starting a batch, end your turn without polling: Bitig resumes the umbrella session once when every running child in the batch has ended.",
      inputSchema: {
        parentTaskId: TASK_REF.describe(
          "Umbrella task ID or ticket code (e.g. BIT-183) whose T3 session is starting the batch",
        ),
        max: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe("Optional maximum number of children to start in this call (capped by the project's max_parallel_children)"),
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveMcpActor(server, extra, options?.fallbackActor);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const parentTaskId = await resolveTaskRef(storage, args.parentTaskId, opts);
        if (!options?.startReadyChildren) {
          throw new ValidationError("start_ready_children", [
            {
              code: "custom",
              path: ["t3Connection"],
              message: "T3 integration is not configured on this server",
              input: args.parentTaskId,
            },
          ]);
        }
        const result = await options.startReadyChildren({
          parentTaskId,
          ...(args.max !== undefined ? { max: args.max } : {}),
          actor,
        });
        return formatSuccessResult(result);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 19b. list_legacy_hierarchy_inventory
  server.registerTool(
    "list_legacy_hierarchy_inventory",
    {
      description:
        "Read-only inventory of legacy inferred parent-child relationships (from run ancestry, mentions, checklists, and reverse dependencies) with provenance and conflict flags so humans can review before importing into explicit task.parentId. Never modifies tasks.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        projectId: PROJECT_REF.optional(),
      },
    },
    async (args, extra) => {
      try {
        const opts = { signal: extra.signal };
        const projectId =
          args.projectId === undefined ? undefined : await resolveProjectRef(storage, args.projectId, opts);
        if (options?.listLegacyHierarchyInventory) {
          return formatSuccessResult(await options.listLegacyHierarchyInventory({ projectId }));
        }
        const [tasks, projects] = await Promise.all([
          storage.getTasks(undefined, opts),
          storage.getProjects(opts),
        ]);
        return formatSuccessResult(
          buildLegacyHierarchyInventory({
            tasks,
            projects,
            hierarchyMode: options?.hierarchyMode ?? DEFAULT_HIERARCHY_MODE,
            ...(projectId ? { projectId } : {}),
          }),
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 20. list_run_levels
  server.registerTool(
    "list_run_levels",
    {
      description:
        "List the organisation's ordered run levels (key, label, description, order, and mapped model selection when configured) so agents can choose valid level keys for task runProfile and start_t3_thread.",
      annotations: { readOnlyHint: true },
      inputSchema: {},
    },
    async () => {
      try {
        const levels = await getRunLevels();
        return formatSuccessResult(levels);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 21. suggest_run_profile
  server.registerTool(
    "suggest_run_profile",
    {
      description:
        "Suggest a run profile (level, effort, touches, parallelSafe, reason, confidence) for a task using the organisation's configured AI router. Stores the suggestion with source 'router' when valid and never overwrites a 'manual' or 'agent' profile.",
      inputSchema: {
        taskId: TASK_REF.optional().describe("Task ID or ticket code, e.g. BIT-12"),
        id: TASK_REF.optional().describe("Alias for taskId"),
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveMcpActor(server, extra, options?.fallbackActor);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const rawRef = args.taskId ?? args.id;
        if (!rawRef) {
          throw new ValidationError("suggest_run_profile", [
            {
              code: "custom",
              path: ["taskId"],
              message: "taskId is required",
              input: rawRef,
            },
          ]);
        }
        const taskId = await resolveTaskRef(storage, rawRef, opts);
        const task = await storage.getTask(taskId, opts);
        if (!task) {
          throw new NotFoundError("task", rawRef);
        }
        if (!options?.suggestTaskRunProfile) {
          const { profile, resolved, nextLevelUp } = await getRunProfileAndResolved(taskId);
          return formatSuccessResult({
            profile,
            resolved,
            suggestion: null,
            suggestionFailure: null,
            stored: false,
            routerEnabled: false,
            ...(nextLevelUp ? { nextLevelUp } : {}),
          });
        }
        const result = await options.suggestTaskRunProfile({
          taskId,
          actor,
          signal: extra.signal,
        });
        return formatSuccessResult(result);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 22. plan_work_queue (#BIT-204)
  server.registerTool(
    "plan_work_queue",
    {
      description:
        "Preview how a free-text prompt (or explicit ticket code list) would be parsed and planned into a work queue across projects, lanes, waves and run selections. Makes no writes (does not route or save task profiles, and does not approve or queue tasks). Tasks still pending approval show with classification 'needs_approval' and queueable: false.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        prompt: z
          .string()
          .trim()
          .min(1)
          .max(WORK_QUEUE_PROMPT_MAX)
          .describe("Free-text prompt to parse and plan, e.g. 'Start BIT-92 to BIT-102, WOR-1 and KMZ-3'"),
        items: z
          .array(TASK_REF)
          .min(1)
          .max(MAX_WORK_QUEUE_ITEMS)
          .optional()
          .describe("Optional explicit ticket codes; when given the prompt is not parsed again"),
      },
    },
    async (args) => {
      try {
        if (!options?.planWorkQueue) {
          throw new ValidationError("plan_work_queue", [
            {
              code: "custom",
              path: ["workQueue"],
              message: "Work queues are not configured on this server",
              input: args.prompt,
            },
          ]);
        }
        return formatSuccessResult(
          await options.planWorkQueue({
            prompt: args.prompt,
            ...(args.items !== undefined ? { items: args.items } : {}),
          }),
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 23. queue_tasks (#BIT-204)
  server.registerTool(
    "queue_tasks",
    {
      description:
        "Queue the listed tasks as a work queue, from ticket codes (e.g. BIT-92) you plan or choose. The worker rebuilds the plan from these codes. Agents cannot approve tasks: tasks still pending approval are left out of the queue and show as 'needs_approval' in the returned plan, and a person must approve them in Bitig. Returns { queued: false, reason: 'nothing_to_queue', plan } when no listed task can be queued.",
      inputSchema: {
        prompt: z
          .string()
          .trim()
          .min(1)
          .max(WORK_QUEUE_PROMPT_MAX)
          .describe("The text the queue was planned from; stored on the queue"),
        items: z
          .array(TASK_REF)
          .min(1)
          .max(MAX_WORK_QUEUE_ITEMS)
          .describe("Ticket codes to queue in order, e.g. ['BIT-92', 'BIT-93']"),
      },
    },
    async (args) => {
      try {
        if (!options?.queueWorkTasks) {
          throw new ValidationError("queue_tasks", [
            {
              code: "custom",
              path: ["workQueue"],
              message: "Work queues are not configured on this server",
              input: args.items,
            },
          ]);
        }
        return formatSuccessResult(await options.queueWorkTasks({ prompt: args.prompt, items: args.items }));
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  // 24. list_work_queues (#BIT-204)
  server.registerTool(
    "list_work_queues",
    {
      description:
        "List work queues with their entries (position, lane, status, task code and title). Returns open queues only unless includeClosed is true.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        includeClosed: z
          .boolean()
          .optional()
          .describe("Also list finished and cancelled queues"),
      },
    },
    async (args) => {
      try {
        if (!options?.listWorkQueues) {
          throw new ValidationError("list_work_queues", [
            {
              code: "custom",
              path: ["workQueue"],
              message: "Work queues are not configured on this server",
              input: args.includeClosed ?? false,
            },
          ]);
        }
        return formatSuccessResult(await options.listWorkQueues({ includeClosed: args.includeClosed ?? false }));
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  if (options?.handoffTask) registerHandoffTool(server, options.handoffTask);
}
