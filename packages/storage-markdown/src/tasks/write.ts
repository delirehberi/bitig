import {
  IdSchema,
  NotFoundError,
  assertTaskContainment,
  assertTaskDeletable,
  assertTaskDependencies,
  buildTask,
  cloneTask,
  completeTaskEntity,
  hasNewDependencies,
  nextTaskNumber,
  parseOrThrow,
  throwIfAborted,
  type CreateTaskInput,
  type OperationOptions,
  type Task,
} from "@bitig/core";
import { locked, userIdentity, type MarkdownContext, type Signal } from "../context";
import { encodeTask } from "../format/codec";
import { attachmentsDirPath, checkpointsDirPath, commentsDirPath, projectFilePath, taskFilePath } from "../layout";
import { locateTask, requireTask } from "./locate";
import { dropDependencies, readAllTasks, readProjectTasks, withTaskCounts } from "./read";

export async function assertProjectExists(ctx: MarkdownContext, projectId: string, signal: Signal): Promise<void> {
  const exists = await ctx.fs.fileExists(projectFilePath(projectId), { signal });
  if (!exists) throw new NotFoundError("project", projectId);
}

async function assertNewTaskValid(ctx: MarkdownContext, task: Task, signal: Signal): Promise<void> {
  const addsDependencies = hasNewDependencies(undefined, task);
  if (task.parentId === undefined && !addsDependencies) return;
  const allTasks = await readAllTasks(ctx, signal);
  if (task.parentId !== undefined) assertTaskContainment(task, allTasks, "saveTask");
  if (addsDependencies) assertTaskDependencies(task, allTasks, "saveTask");
}

export async function saveTask(ctx: MarkdownContext, input: CreateTaskInput, opts?: OperationOptions): Promise<Task> {
  throwIfAborted(opts?.signal);
  return locked(ctx, opts?.signal, async () => {
    const projectId = parseOrThrow(IdSchema, input.projectId, "saveTask");
    const siblings = await readProjectTasks(ctx, projectId, opts?.signal);
    const task = buildTask({
      input: input,
      deps: ctx.deps,
      number: nextTaskNumber(siblings),
      actor: opts?.actor,
      user: userIdentity(opts),
    });
    await assertProjectExists(ctx, task.projectId, opts?.signal);
    await assertNewTaskValid(ctx, task, opts?.signal);

    const filePath = taskFilePath(task.projectId, task.id);
    await ctx.fs.writeTextAtomic(filePath, encodeTask(task), { signal: opts?.signal });
    return cloneTask(task);
  });
}

export async function deleteTask(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteTask");
  const signal = opts?.signal;

  return locked(ctx, signal, async () => {
    const found = await locateTask(ctx, validId, signal);
    if (found === null) throw new NotFoundError("task", validId);

    const projectTasks = await readProjectTasks(ctx, found.projectId, signal);
    assertTaskDeletable(validId, projectTasks, "deleteTask");

    await ctx.fs.removeFile(found.filePath, { signal });
    await ctx.fs.removeDir(commentsDirPath(found.projectId, validId), { signal });
    await ctx.fs.removeDir(checkpointsDirPath(found.projectId, validId), { signal });
    await ctx.fs.removeDir(attachmentsDirPath(found.projectId, validId), { signal });
    await dropDependencies(ctx, new Set([validId]), signal);
  });
}

export async function completeTask(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<Task> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "completeTask");

  return locked(ctx, opts?.signal, async () => {
    const { location, task } = await requireTask(ctx, validId, opts?.signal);
    const next = completeTaskEntity({
      task: task,
      now: ctx.deps.clock(),
      actor: opts?.actor,
      overrideBlockedBy: opts?.overrideBlockedBy,
      user: userIdentity(opts),
    });
    await ctx.fs.writeTextAtomic(location.filePath, encodeTask(next), { signal: opts?.signal });
    return withTaskCounts(ctx, { projectId: location.projectId, task: next }, opts?.signal);
  });
}
