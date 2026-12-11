/**
 * Task write tools: add_task and update_task.
 */
import {
  ChecklistSchema,
  CreateTaskInputSchema,
  type CreateTaskInput,
  DueDateSchema,
  NeedsHumanSchema,
  RoleTemplateIdSchema,
  NotFoundError,
  SourceThreadIdSchema,
  TaskOrderSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  TaskTitleSchema,
  checkNewTaskStatus,
  planMilestones,
  resolveProjectRef,
  resolveTaskRef,
  resolveTaskRefs,
  type OperationOptions,
  type StorageProvider,
  type Task,
} from "@bitig/core";
import { z } from "zod";
import type { RegisterBitigToolsOptions } from "../options";
import { runTool, type ToolArgs, type ToolContext, type ToolExtra } from "./context";
import { formatTaskResultWithWarnings } from "./cross-umbrella";
import {
  AgentRunProfileInputSchema,
  CHECKLIST_DESCRIPTION,
  DEPENDS_ON_DESCRIPTION,
  NEEDS_HUMAN_DESCRIPTION,
  PROJECT_REF,
  ROLE_ID_DESCRIPTION,
  SOURCE_THREAD_ID_DESCRIPTION,
  TASK_REF,
} from "./schemas";

/** Statuses after which `onTaskFinished` runs. */
const FINISHED_STATUSES: ReadonlySet<Task["status"]> = new Set<Task["status"]>(["done", "archived"]);

const addTaskInput = {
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
  parentId: TASK_REF.optional().describe("Optional explicit same-project parent task ID or ticket code (e.g. BIT-10)"),
  dependsOn: z.array(TASK_REF).optional().describe(DEPENDS_ON_DESCRIPTION),
  runProfile: AgentRunProfileInputSchema.optional(),
  sourceThreadId: SourceThreadIdSchema.optional().describe(SOURCE_THREAD_ID_DESCRIPTION),
  roleId: RoleTemplateIdSchema.optional().describe(ROLE_ID_DESCRIPTION),
};

/** The host may replace the save, e.g. to route the new task to a role first (#BIT-236). */
function createNewTask(
  { storage, options }: ToolContext,
  input: CreateTaskInput,
  opts: OperationOptions,
): Promise<Task> {
  return options?.createTask ? options.createTask(input, opts) : storage.saveTask(input, opts);
}

async function addTask(context: ToolContext, args: ToolArgs<typeof addTaskInput>, extra: ToolExtra) {
  const { storage, withCode } = context;
  const actor = context.actorFor(extra);
  const opts: OperationOptions = { signal: extra.signal, actor };
  const { dependsOn: dependencyRefs, parentId: parentRef, runProfile, ...rest } = args;
  if (runProfile?.level) await context.assertValidRunLevelKey(runProfile.level, "add_task");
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
  const task = await createNewTask(context, parsed, opts);
  const savedProfile =
    runProfile !== undefined
      ? await context.saveRunProfileForTask(task.id, runProfile, { actor, context: "add_task" })
      : undefined;
  const coded = await withCode(task, opts);
  const payload = savedProfile !== undefined ? { ...coded, runProfile: savedProfile } : coded;
  return formatTaskResultWithWarnings({ context, task, dependsOn, opts, payload });
}

function registerAddTask(context: ToolContext): void {
  context.server.registerTool(
    "add_task",
    {
      description:
        "Add a new task to a project in Backlog (status todo, awaiting approval). The result's code (e.g. BIT-12) names the task from then on. The task cannot be started or completed until a person approves it, nor while any task in dependsOn is unfinished.",
      inputSchema: addTaskInput,
    },
    (args, extra) => runTool(() => addTask(context, args, extra)),
  );
}

const updateTaskInput = {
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
    .describe("Explicit same-project parent task ID or ticket code, or null to detach from current parent."),
  dependsOn: z
    .array(TASK_REF)
    .nullable()
    .optional()
    .describe(`${DEPENDS_ON_DESCRIPTION} Replaces the whole list; null or [] removes it.`),
  runProfile: AgentRunProfileInputSchema.optional(),
  roleId: RoleTemplateIdSchema.nullable().optional().describe(`${ROLE_ID_DESCRIPTION} null unassigns the role.`),
};

type UpdateTaskArgs = ToolArgs<typeof updateTaskInput>;
type TaskPatch = Parameters<StorageProvider["updateTask"]>[1];

async function resolveParentRef(
  storage: StorageProvider,
  parentRef: string | null | undefined,
  opts: OperationOptions,
): Promise<string | null | undefined> {
  if (parentRef === undefined || parentRef === null) return parentRef;
  return await resolveTaskRef(storage, parentRef, opts);
}

/** Resolves dependency refs to IDs; an empty list clears dependencies, as null does. */
async function resolveDependsOn(
  storage: StorageProvider,
  refs: readonly string[] | null | undefined,
  opts: OperationOptions,
): Promise<string[] | null | undefined> {
  const resolved = refs ? await resolveTaskRefs(storage, refs, opts) : undefined;
  return refs === null || resolved?.length === 0 ? null : resolved;
}

async function assertReparentAllowed(
  { storage, options }: ToolContext,
  id: string,
  parentId: string | null | undefined,
  opts: OperationOptions,
): Promise<void> {
  if (parentId === undefined) return;
  const existing = await storage.getTask(id, opts);
  if (existing && (parentId ?? undefined) !== existing.parentId) {
    await options?.assertHierarchyMutationAllowed?.({ action: "reparent", taskId: id });
  }
}

interface TaskUpdate {
  readonly task: Task;
  readonly before: Task | undefined;
  readonly patch: TaskPatch;
}

function isNeedsHumanCleared(before: Task | undefined, after: Task): boolean {
  return before?.needsHuman !== undefined && after.needsHuman === undefined;
}

/** Runs the host callbacks for needsHuman being set or cleared. */
async function runNeedsHumanHooks(options: RegisterBitigToolsOptions | undefined, change: TaskUpdate): Promise<void> {
  const { task, before, patch } = change;
  if (typeof patch.needsHuman === "string" && patch.needsHuman.trim().length > 0) {
    await options?.onTaskNeedsHuman?.(task);
    return;
  }
  if (patch.needsHuman === null && isNeedsHumanCleared(before, task)) await options?.onTaskNeedsHumanResolved?.(task);
}

async function runUpdateHooks(options: RegisterBitigToolsOptions | undefined, change: TaskUpdate): Promise<void> {
  const { status } = change.patch;
  if (status !== undefined && FINISHED_STATUSES.has(status)) await options?.onTaskFinished?.(change.task);
  await runNeedsHumanHooks(options, change);
}

/** Saves timeline milestones for checklist and needsHuman changes. */
async function recordUpdateMilestones(
  options: RegisterBitigToolsOptions | undefined,
  change: TaskUpdate,
): Promise<void> {
  const { task, before, patch } = change;
  const plan = patch.checklist !== undefined && before ? planMilestones(before.checklist, task.checklist) : [];
  const blocked = patch.needsHuman ? [{ kind: "blocked" as const, reason: patch.needsHuman }] : [];
  await options?.recordRunMilestones?.(task.id, [...plan, ...blocked]);
}

interface PatchParts {
  readonly rest: Omit<UpdateTaskArgs, "id" | "projectId" | "parentId" | "dependsOn" | "runProfile">;
  readonly parentId: string | null | undefined;
  readonly dependsOn: string[] | null | undefined;
  readonly projectRef: string | undefined;
}

async function buildTaskPatch({ storage }: ToolContext, parts: PatchParts, opts: OperationOptions): Promise<TaskPatch> {
  const { rest, parentId, dependsOn, projectRef } = parts;
  return {
    ...rest,
    ...(parentId !== undefined ? { parentId } : {}),
    ...(dependsOn !== undefined ? { dependsOn } : {}),
    ...(projectRef !== undefined ? { projectId: await resolveProjectRef(storage, projectRef, opts) } : {}),
  };
}

/** Applies the patch; a run-profile-only update reads the task instead of rewriting it. */
async function applyTaskPatch(
  storage: StorageProvider,
  target: { readonly id: string; readonly ref: string; readonly profileOnlyAllowed: boolean },
  patch: TaskPatch,
  opts: OperationOptions,
): Promise<Task> {
  const hasTaskPatch = Object.values(patch).some((value) => value !== undefined);
  if (hasTaskPatch || !target.profileOnlyAllowed) return await storage.updateTask(target.id, patch, opts);
  return await getExistingTask(storage, target.id, target.ref, opts);
}

async function prepareUpdateTask(context: ToolContext, args: UpdateTaskArgs, extra: ToolExtra) {
  const actor = context.actorFor(extra);
  const opts: OperationOptions = { signal: extra.signal, actor };
  const { id: ref, projectId: projectRef, parentId: parentRef, dependsOn: dependencyRefs, runProfile, ...rest } = args;
  const id = await resolveTaskRef(context.storage, ref, opts);
  if (runProfile?.level) await context.assertValidRunLevelKey(runProfile.level, "update_task");
  const parentId = await resolveParentRef(context.storage, parentRef, opts);
  await assertReparentAllowed(context, id, parentId, opts);
  const dependsOn = await resolveDependsOn(context.storage, dependencyRefs, opts);
  if (rest.status !== undefined) {
    await context.assertAgentMayMove({ id, status: rest.status, context: "update_task", dependsOn }, opts);
  }
  return { opts, actor, ref, id, parentId, dependsOn, projectRef, runProfile, rest };
}

async function updateTask(context: ToolContext, args: UpdateTaskArgs, extra: ToolExtra) {
  const prepared = await prepareUpdateTask(context, args, extra);
  const { storage, options, withCode } = context;
  const { opts, actor, ref, id, parentId, dependsOn, projectRef, runProfile, rest } = prepared;
  const patch = await buildTaskPatch(context, { rest, parentId, dependsOn, projectRef }, opts);
  const before =
    patch.checklist !== undefined || rest.needsHuman === null
      ? ((await storage.getTask(id, opts)) ?? undefined)
      : undefined;
  const task = await applyTaskPatch(storage, { id, ref, profileOnlyAllowed: runProfile !== undefined }, patch, opts);
  const savedProfile =
    runProfile !== undefined
      ? await context.saveRunProfileForTask(task.id, runProfile, { actor, context: "update_task" })
      : undefined;
  await runUpdateHooks(options, { task, before, patch });
  await recordUpdateMilestones(options, { task, before, patch });
  const coded = await withCode(task, opts);
  const payload = savedProfile !== undefined ? { ...coded, runProfile: savedProfile } : coded;
  const warningDeps = dependsOn === undefined ? (task.dependsOn ?? []) : (dependsOn ?? []);
  return formatTaskResultWithWarnings({ context, task, dependsOn: warningDeps, opts, payload });
}

async function getExistingTask(
  storage: StorageProvider,
  id: string,
  ref: string,
  opts: OperationOptions,
): Promise<Task> {
  const existing = await storage.getTask(id, opts);
  if (!existing) throw new NotFoundError("task", ref);
  return existing;
}

function registerUpdateTask(context: ToolContext): void {
  context.server.registerTool(
    "update_task",
    {
      description:
        "Update task fields (set null to clear optional fields). Moving a task to another project gives it a new code there, and is refused while the task has a parent or children. Moving it to in_progress or done is refused while it awaits approval or any task it depends on is unfinished.",
      inputSchema: updateTaskInput,
    },
    (args, extra) => runTool(() => updateTask(context, args, extra)),
  );
}

export function registerTaskMutationTools(context: ToolContext): void {
  registerAddTask(context);
  registerUpdateTask(context);
}
