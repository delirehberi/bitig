/**
 * Task tools: list, pick up, read, complete and delete tasks, plus plan and run timeline tools.
 */
import {
  NotFoundError,
  StorageError,
  backfillTicketCodes,
  blockingTasks,
  buildMentionIndex,
  buildProjectWorkContext,
  dependencyLinks,
  hierarchyLinks,
  isPendingFeedbackTask,
  resolveProjectRef,
  resolveTaskRef,
  selectProjectWork,
  withTaskCodes,
  type OperationOptions,
  type Task,
} from "@bitig/core";
import { z } from "zod";
import { formatSuccessResult } from "../errors";
import { registerPlanTools } from "../plan-tools";
import { registerRunTools } from "../run-tools";
import { runTool, type RunProfileState, type ToolArgs, type ToolContext } from "./context";
import { registerTaskMutationTools } from "./task-mutations";
import { PROJECT_REF, TASK_REF } from "./schemas";

const listTasksInput = {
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
};

async function listTasks({ storage }: ToolContext, args: ToolArgs<typeof listTasksInput>, opts: OperationOptions) {
  const projectId = args.projectId === undefined ? undefined : await resolveProjectRef(storage, args.projectId, opts);
  // Every task, since a dependency can live in another project.
  const all = withTaskCodes(await storage.getTasks(undefined, opts), await storage.getProjects(opts));
  const byId = new Map(all.map((task) => [task.id, task]));
  const listed = all
    .filter((task) => projectId === undefined || task.projectId === projectId)
    .map((task) => {
      const blockedBy = blockingTasks(task, byId).map((t) => t.code ?? t.id);
      return blockedBy.length > 0 ? { ...task, blockedBy } : task;
    });
  return listed.filter(
    (task) =>
      (args.pendingApproval === true || !isPendingFeedbackTask(task)) &&
      (args.needsHuman === undefined || (task.needsHuman !== undefined) === args.needsHuman) &&
      (args.pendingApproval === undefined || (task.pendingApproval === true) === args.pendingApproval) &&
      (args.blocked === undefined || "blockedBy" in task === args.blocked),
  );
}

function registerListTasks(context: ToolContext): void {
  context.server.registerTool(
    "list_tasks",
    {
      description:
        "List tasks with their ticket codes, optionally filtered by project ID or key, to the tasks that need a human, to the tasks awaiting approval, or to blocked tasks. A blocked task lists the codes of its unfinished dependencies in blockedBy and cannot be started or completed until they are done or archived.",
      annotations: { readOnlyHint: true },
      inputSchema: listTasksInput,
    },
    (args, extra) => runTool(async () => formatSuccessResult(await listTasks(context, args, { signal: extra.signal }))),
  );
}

function registerNextTask({ server, storage }: ToolContext): void {
  server.registerTool(
    "next_task",
    {
      description:
        "Pick up project work without listing its history. Returns up to three in-progress tasks (latest touch first), three actionable todo tasks (canonical order), overlapping live gate counts, and bounded description, checklist, recent comments and latest checkpoint for the primary ungated task. Archived projects have no actionable work. Text ending in … and omitted counts indicate truncation; use get_task or resume_from_checkpoint for full context. A checkpoint never overrides approval, dependencies or needsHuman.",
      annotations: { readOnlyHint: true },
      inputSchema: { projectId: PROJECT_REF },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const projectId = await resolveProjectRef(storage, args.projectId, opts);
        const project = await storage.getProject(projectId, opts);
        if (project === null) throw new NotFoundError("project", args.projectId);
        const tasks = (await storage.getTasks(undefined, opts)).filter((task) => !isPendingFeedbackTask(task));
        const summary = selectProjectWork(project, tasks);
        const primary = tasks.find((task) => task.id === summary.primary?.id);
        if (primary === undefined) return formatSuccessResult({ ...summary, context: null });
        const [checkpoints, comments] = await Promise.all([
          storage.getCheckpoints(primary.id, opts),
          storage.getComments(primary.id, opts),
        ]);
        return formatSuccessResult({ ...summary, context: buildProjectWorkContext(primary, checkpoints, comments) });
      }),
  );
}

/** The model a task would run on, with where the choice came from. */
function describeResolvedModel({ resolved }: RunProfileState) {
  if (!resolved.selection) return null;
  return {
    ...resolved.selection,
    source: resolved.source,
    ...(resolved.levelKey ? { levelKey: resolved.levelKey } : {}),
    ...(resolved.skippedReason ? { skippedReason: resolved.skippedReason } : {}),
  };
}

async function taskHandoffs({ options }: ToolContext, taskId: string) {
  return options?.getTaskHandoffs ? { handoffs: await options.getTaskHandoffs(taskId) } : {};
}

async function getTask(context: ToolContext, ref: string, opts: OperationOptions) {
  const { storage } = context;
  const id = await resolveTaskRef(storage, ref, opts);
  const task = await storage.getTask(id, opts);
  if (task === null) throw new NotFoundError("task", ref);
  const [comments, attachments, tasks, projects, runSelection] = await Promise.all([
    storage.getComments(id, opts),
    storage.getAttachments(id, opts).catch((err: unknown) => {
      if (err instanceof StorageError && err.reason === "unsupported") return [];
      throw err;
    }),
    storage.getTasks(undefined, opts),
    storage.getProjects(opts),
    context.getRunProfileAndResolved(id),
  ]);
  return formatSuccessResult({
    ...(await context.withCode(task, opts)),
    comments,
    attachments,
    ...hierarchyLinks(task, tasks, projects),
    ...buildMentionIndex(tasks, projects).linksFor(task, comments),
    ...dependencyLinks(task, tasks, projects),
    runProfile: runSelection.profile,
    resolvedRunSelection: runSelection.resolved,
    resolvedModel: describeResolvedModel(runSelection),
    ...(runSelection.nextLevelUp ? { nextLevelUp: runSelection.nextLevelUp } : {}),
    ...(await taskHandoffs(context, id)),
  });
}

function registerGetTask(context: ToolContext): void {
  context.server.registerTool(
    "get_task",
    {
      description:
        "Get a task by its ID or ticket code (e.g. BIT-12), with its comments and attachments oldest first, its runProfile and resolved model selection, explicit parent and direct children, the tasks it mentions (#BIT-12 in its description, subtasks or comments) as mentions, the tasks that mention it as mentionedIn, the tasks it depends on as dependsOn, the tasks that depend on it as dependents, and the unfinished ones it waits on as blockedBy",
      annotations: { readOnlyHint: true },
      inputSchema: { id: TASK_REF },
    },
    (args, extra) => runTool(() => getTask(context, args.id, { signal: extra.signal })),
  );
}

function registerCompleteTask(context: ToolContext): void {
  const { server, storage, options } = context;
  server.registerTool(
    "complete_task",
    {
      description:
        "Mark a task as completed/done (idempotent). Refused while the task awaits approval or any task it depends on is unfinished.",
      annotations: { idempotentHint: true },
      inputSchema: { id: TASK_REF },
    },
    (args, extra) =>
      runTool(async () => {
        const opts: OperationOptions = { signal: extra.signal, actor: context.actorFor(extra) };
        const id = await resolveTaskRef(storage, args.id, opts);
        await context.assertAgentMayMove({ id, status: "done", context: "complete_task" }, opts);
        const task: Task = await storage.completeTask(id, opts);
        await options?.onTaskFinished?.(task);
        return formatSuccessResult(await context.withCode(task, opts));
      }),
  );
}

function registerDeleteTask({ server, storage, options }: ToolContext): void {
  server.registerTool(
    "delete_task",
    {
      description:
        "Permanently delete a task by ID or ticket code. Refused while the task still has child tasks or an active delegation run.",
      annotations: { destructiveHint: true },
      inputSchema: { id: TASK_REF },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const id = await resolveTaskRef(storage, args.id, opts);
        await options?.assertHierarchyMutationAllowed?.({ action: "delete", taskId: id });
        await storage.deleteTask(id, opts);
        return formatSuccessResult({ success: true, deletedTaskId: id });
      }),
  );
}

function registerBackfillTicketCodes({ server, storage }: ToolContext): void {
  server.registerTool(
    "backfill_ticket_codes",
    {
      description:
        "Give projects created before ticket codes a key and number their tasks, oldest first. Safe to run again; existing codes never change.",
      annotations: { idempotentHint: true },
      inputSchema: {},
    },
    (_args, extra) =>
      runTool(async () => {
        const result = await backfillTicketCodes(storage, { signal: extra.signal });
        return formatSuccessResult({ keyedProjects: result.projects, numberedTasks: result.tasks });
      }),
  );
}

export function registerTaskTools(context: ToolContext): void {
  registerListTasks(context);
  registerNextTask(context);
  registerGetTask(context);
  registerTaskMutationTools(context);
  // Registered between update_task and complete_task to keep the tool list order stable.
  registerPlanTools({
    server: context.server,
    storage: context.storage,
    taskRef: TASK_REF,
    resolveActor: context.actorFor,
    withCode: context.withCode,
    recordRunMilestones: context.options?.recordRunMilestones,
  });
  registerRunTools({
    server: context.server,
    taskRef: TASK_REF,
    reportChecks: context.options?.reportChecks,
    requestApproval: context.options?.requestApproval,
  });
  registerCompleteTask(context);
  registerDeleteTask(context);
  registerBackfillTicketCodes(context);
}
