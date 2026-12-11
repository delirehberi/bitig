/**
 * T3 Code tools: git metadata reporting, umbrella child sessions, thread launch and the legacy hierarchy inventory.
 */
import {
  DEFAULT_HIERARCHY_MODE,
  NotFoundError,
  ReportChildMergeInputSchema,
  ReportT3GitMetadataInputSchema,
  RunLevelKeySchema,
  T3ModelSelectionOptionsSchema,
  T3WorkspaceStrategySchema,
  ValidationError,
  buildLegacyHierarchyInventory,
  checkStatusChange,
  resolveProjectRef,
  resolveTaskRef,
  type OperationOptions,
} from "@bitig/core";
import { z } from "zod";
import { formatSuccessResult } from "../errors";
import { runTool, type ToolArgs, type ToolContext, type ToolExtra } from "./context";
import { PROJECT_REF, TASK_REF } from "./schemas";
import { registerUmbrellaSyncTools } from "./t3-sync";

const T3_NOT_CONFIGURED = "T3 integration is not configured on this server";

function t3NotConfigured(tool: string, input: unknown): ValidationError {
  return new ValidationError(tool, [{ code: "custom", path: ["t3Connection"], message: T3_NOT_CONFIGURED, input }]);
}

function registerReportGitMetadata({ server, storage, options }: ToolContext): void {
  server.registerTool(
    "report_t3_git_metadata",
    {
      description:
        "Record Git metadata for the current task run (branch, headSha, worktreePath, dirty / uncommittedChanges, changedPaths, diffStat, pullRequestUrls). Pass the runId from your launch instructions (or your T3 threadId; omit threadId when you only have runId — never substitute a provider-local thread or conversation ID such as CODEX_THREAD_ID). Umbrella sessions must report clean git metadata (branch, headSha, worktreePath, dirty: false) before starting child tasks. Omitted fields preserve saved values; null clears a field and [] clears PR links or changedPaths. Never guess metadata.",
      inputSchema: ReportT3GitMetadataInputSchema.shape,
    },
    (args, extra) =>
      runTool(async () => {
        const taskId = await resolveTaskRef(storage, args.taskId, { signal: extra.signal });
        if (!(await storage.getTask(taskId, { signal: extra.signal }))) throw new NotFoundError("task", taskId);
        if (!options?.reportT3GitMetadata) throw new Error("T3 metadata reporting is not configured on this server");
        const run = await options.reportT3GitMetadata({ ...args, taskId }, extra.signal);
        return formatSuccessResult({ run });
      }),
  );
}

function registerReportChildMerge({ server, storage, options }: ToolContext): void {
  server.registerTool(
    "report_child_merge",
    {
      description:
        "Record that an umbrella task's T3 session merged a finished child task's branch into the umbrella's integration branch (`merged_at` / `merged_sha`). Call this after merging each finished child branch in task order and running `make check`.",
      inputSchema: {
        parentTaskId: TASK_REF.describe(
          "Umbrella task ID or ticket code (e.g. BIT-183) whose integration branch received the merge",
        ),
        childTaskId: TASK_REF.describe("Finished child task ID or ticket code (e.g. BIT-190) whose branch was merged"),
        mergedSha: ReportChildMergeInputSchema.shape.mergedSha.describe(
          "Full or short Git commit SHA on the umbrella integration branch after merging the child branch",
        ),
      },
    },
    (args, extra) =>
      runTool(async () => {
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
        if (!options?.reportChildMerge) throw new Error("T3 child merge reporting is not configured on this server");
        const child = await options.reportChildMerge(
          { parentTaskId, childTaskId, mergedSha: args.mergedSha },
          extra.signal,
        );
        return formatSuccessResult({ child });
      }),
  );
}

const startT3ThreadInput = {
  taskId: TASK_REF,
  parentTaskId: TASK_REF.optional().describe(
    "Umbrella task whose T3 session starts this task as a child session, as a task ID or ticket code, e.g. TAS-1. It must have an active T3 session and, in explicit hierarchy mode, match the child task's parentId.",
  ),
  workspaceStrategy: T3WorkspaceStrategySchema.optional().describe(
    "Workspace strategy: 'worktree' (default, isolated git worktree; required when parentTaskId is passed) or 'root'",
  ),
  providerInstanceId: z.string().trim().min(1).max(200).optional().describe("Optional T3 provider instance ID"),
  model: z.string().trim().min(1).max(200).optional().describe("Optional explicit model slug override to run in T3"),
  options: T3ModelSelectionOptionsSchema.optional().describe(
    "Optional model options (e.g. [{ id: 'effort', value: 'high' }]) when overriding the model",
  ),
  level: RunLevelKeySchema.optional().describe(
    "Optional run level key override (call list_run_levels to inspect valid keys), e.g. 'cheap', 'standard', 'strong'",
  ),
};

type StartT3ThreadArgs = ToolArgs<typeof startT3ThreadInput>;

/** In explicit hierarchy mode a child session's task must already name the umbrella as its parent. */
async function assertChildOfUmbrella(
  context: ToolContext,
  args: StartT3ThreadArgs,
  link: { readonly taskId: string; readonly parentTaskId: string },
  opts: OperationOptions,
): Promise<void> {
  const task = await context.storage.getTask(link.taskId, opts);
  if (!task || task.parentId === link.parentTaskId) return;
  const parentTask = await context.storage.getTask(link.parentTaskId, opts);
  const parentLabel = parentTask
    ? ((await context.withCode(parentTask, opts)).code ?? parentTask.id)
    : link.parentTaskId;
  throw new ValidationError("start_t3_thread", [
    {
      code: "custom",
      path: ["parentTaskId"],
      message: `Task ${task.id} must have parentId set to umbrella task ${parentLabel} before launching as a child session.`,
      input: args.parentTaskId,
    },
  ]);
}

/** Dependencies still blocking the launch; the umbrella parent is exempt in legacy hierarchy mode. */
async function launchDependencies(
  { storage }: ToolContext,
  link: { readonly taskId: string; readonly parentTaskId: string | undefined },
  opts: OperationOptions,
  isLegacyMode: boolean,
): Promise<string[] | undefined> {
  if (link.parentTaskId === undefined || !isLegacyMode) return undefined;
  const task = await storage.getTask(link.taskId, opts);
  return task ? (task.dependsOn ?? []).filter((id) => id !== link.parentTaskId) : undefined;
}

async function isLegacyLaunch(options: ToolContext["options"], parentTaskId: string | undefined): Promise<boolean> {
  if (options?.hierarchyMode === "legacy") return true;
  return parentTaskId !== undefined && (await options?.isLegacyHierarchyParent?.(parentTaskId)) === true;
}

async function startT3Thread(context: ToolContext, args: StartT3ThreadArgs, extra: ToolExtra) {
  const { storage, options, withCode } = context;
  const actor = context.actorFor(extra);
  const opts: OperationOptions = { signal: extra.signal, actor };
  const taskId = await resolveTaskRef(storage, args.taskId, opts);
  if (args.level) await context.assertValidRunLevelKey(args.level, "start_t3_thread");
  const parentTaskId =
    args.parentTaskId === undefined ? undefined : await resolveTaskRef(storage, args.parentTaskId, opts);
  const isLegacyMode = await isLegacyLaunch(options, parentTaskId);
  if (parentTaskId !== undefined && !isLegacyMode) {
    await assertChildOfUmbrella(context, args, { taskId, parentTaskId }, opts);
  }
  const dependsOn = await launchDependencies(context, { taskId, parentTaskId }, opts, isLegacyMode);
  await checkStatusChange({
    storage: storage,
    id: taskId,
    status: "in_progress",
    context: "start_t3_thread",
    opts: {
      signal: opts.signal,
      ...(dependsOn ? { dependsOn } : {}),
    },
  });
  if (!options?.startT3Thread) throw t3NotConfigured("start_t3_thread", args.taskId);
  const { workspaceStrategy, providerInstanceId, model, level } = args;
  const result = await options.startT3Thread({
    taskId,
    workspaceStrategy,
    providerInstanceId,
    model,
    options: args.options,
    level,
    actor,
    ...(parentTaskId ? { parentTaskId } : {}),
  });
  return formatSuccessResult({ run: result.run, task: await withCode(result.task, opts) });
}

function registerStartT3Thread(context: ToolContext): void {
  context.server.registerTool(
    "start_t3_thread",
    {
      description:
        "Launch a T3 Code thread for a task on the connected T3 host. Refused if the task is archived, has pendingApproval: true, has unfinished dependencies in dependsOn, belongs to an unmapped project, or if no T3 host is connected. Moves the task to in_progress and records the T3 thread link. From an umbrella task's T3 session, pass parentTaskId to start a child task (which must have explicit parentId set to parentTaskId in the same project, use workspaceStrategy 'worktree', branch from the umbrella's reported branch/head with no uncommitted changes, stay under the project's max_parallel_children, and have no path overlap with running siblings): the umbrella session then waits (waiting_subagent), so end your turn; Bitig resumes it once every running child in the batch has ended. Checklist items are steps of a task, never child sessions.",
      inputSchema: startT3ThreadInput,
    },
    (args, extra) => runTool(() => startT3Thread(context, args, extra)),
  );
}

function registerStartReadyChildren(context: ToolContext): void {
  const { server, storage, options } = context;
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
          .describe(
            "Optional maximum number of children to start in this call (capped by the project's max_parallel_children)",
          ),
      },
    },
    (args, extra) =>
      runTool(async () => {
        const actor = context.actorFor(extra);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const parentTaskId = await resolveTaskRef(storage, args.parentTaskId, opts);
        if (!options?.startReadyChildren) throw t3NotConfigured("start_ready_children", args.parentTaskId);
        const result = await options.startReadyChildren({
          parentTaskId,
          ...(args.max !== undefined ? { max: args.max } : {}),
          actor,
        });
        return formatSuccessResult(result);
      }),
  );
}

function registerListLegacyHierarchyInventory({ server, storage, options }: ToolContext): void {
  server.registerTool(
    "list_legacy_hierarchy_inventory",
    {
      description:
        "Read-only inventory of legacy inferred parent-child relationships (from run ancestry, mentions, checklists, and reverse dependencies) with provenance and conflict flags so humans can review before importing into explicit task.parentId. Never modifies tasks.",
      annotations: { readOnlyHint: true },
      inputSchema: { projectId: PROJECT_REF.optional() },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const projectId =
          args.projectId === undefined ? undefined : await resolveProjectRef(storage, args.projectId, opts);
        if (options?.listLegacyHierarchyInventory) {
          return formatSuccessResult(await options.listLegacyHierarchyInventory({ projectId }));
        }
        const [tasks, projects] = await Promise.all([storage.getTasks(undefined, opts), storage.getProjects(opts)]);
        return formatSuccessResult(
          buildLegacyHierarchyInventory({
            tasks,
            projects,
            hierarchyMode: options?.hierarchyMode ?? DEFAULT_HIERARCHY_MODE,
            ...(projectId ? { projectId } : {}),
          }),
        );
      }),
  );
}

export function registerT3Tools(context: ToolContext): void {
  registerReportGitMetadata(context);
  registerReportChildMerge(context);
  registerUmbrellaSyncTools(context);
  registerStartT3Thread(context);
  registerStartReadyChildren(context);
  registerListLegacyHierarchyInventory(context);
}
