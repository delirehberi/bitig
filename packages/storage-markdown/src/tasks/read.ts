import {
  IdSchema,
  StorageError,
  TaskFilterSchema,
  cloneTask,
  compareTasks,
  parseOrThrow,
  throwIfAborted,
  withTaskAttachmentCount,
  withTaskCommentCount,
  withoutDependencies,
  type OperationOptions,
  type Task,
  type TaskFilter,
} from "@bitig/core";
import { countTaskAttachments } from "../attachments/files";
import { countTaskComments } from "../comments";
import { locked, type MarkdownContext, type Signal } from "../context";
import { decodeTask, encodeTask } from "../format/codec";
import { projectDirPath, taskFilePath, taskIdFromFileName } from "../layout";
import { listFileIds, listProjectIds } from "../scan";
import { locateTask } from "./locate";

export async function withTaskCounts(
  ctx: MarkdownContext,
  { projectId, task }: { projectId: string; task: Task },
  signal: Signal,
): Promise<Task> {
  const commentCount = await countTaskComments(ctx, { projectId, taskId: task.id }, signal);
  const attachmentCount = await countTaskAttachments(ctx, { projectId, taskId: task.id }, signal);
  return withTaskAttachmentCount(withTaskCommentCount(task, commentCount), attachmentCount);
}

function listTaskIds(ctx: MarkdownContext, projectId: string, signal: Signal): Promise<string[]> {
  return listFileIds(ctx, { dir: projectDirPath(projectId), idFromFileName: taskIdFromFileName }, signal);
}

async function readTaskFile(
  ctx: MarkdownContext,
  { projectId, taskId }: { projectId: string; taskId: string },
  signal: Signal,
): Promise<Task | null> {
  const filePath = taskFilePath(projectId, taskId);
  const text = await ctx.fs.readText(filePath, { signal });
  if (text === null) return null;
  const task = decodeTask(projectId, taskId, text, filePath);
  return withTaskCounts(ctx, { projectId, task }, signal);
}

/** One project's tasks, unsorted; call under the lock. */
export async function readProjectTasks(ctx: MarkdownContext, projectId: string, signal: Signal): Promise<Task[]> {
  const tasks: Task[] = [];
  for (const taskId of await listTaskIds(ctx, projectId, signal)) {
    throwIfAborted(signal);
    const task = await readTaskFile(ctx, { projectId, taskId }, signal);
    if (task !== null) tasks.push(task);
  }
  return tasks;
}

/** Every task in every project, unsorted; call under the lock. */
export async function readAllTasks(ctx: MarkdownContext, signal: Signal): Promise<Task[]> {
  const tasks: Task[] = [];
  const seenTaskIds = new Map<string, string>(); // taskId -> projectPath

  for (const projectId of await listProjectIds(ctx, signal)) {
    for (const taskId of await listTaskIds(ctx, projectId, signal)) {
      throwIfAborted(signal);
      const filePath = taskFilePath(projectId, taskId);
      const previousPath = seenTaskIds.get(taskId);
      if (previousPath !== undefined) {
        throw new StorageError("corrupt", `Duplicate task ID ${taskId} found in multiple locations`, {
          location: `${previousPath} and ${filePath}`,
        });
      }
      seenTaskIds.set(taskId, filePath);
      const task = await readTaskFile(ctx, { projectId, taskId }, signal);
      if (task !== null) tasks.push(task);
    }
  }
  return tasks;
}

/**
 * Removes `removedIds` from every remaining task's `dependsOn`, rewriting only the tasks that
 * change; call under the lock.
 */
export async function dropDependencies(
  ctx: MarkdownContext,
  removedIds: ReadonlySet<string>,
  signal: Signal,
): Promise<void> {
  for (const task of await readAllTasks(ctx, signal)) {
    const next = withoutDependencies(task, removedIds);
    if (next === undefined) continue;
    throwIfAborted(signal);
    await ctx.fs.writeTextAtomic(taskFilePath(next.projectId, next.id), encodeTask(next), { signal });
  }
}

export async function getTasks(ctx: MarkdownContext, filter?: TaskFilter, opts?: OperationOptions): Promise<Task[]> {
  throwIfAborted(opts?.signal);
  const parsedFilter = filter === undefined ? undefined : parseOrThrow(TaskFilterSchema, filter, "getTasks");

  return locked(ctx, opts?.signal, async () => {
    const tasks =
      parsedFilter?.projectId !== undefined
        ? await readProjectTasks(ctx, parsedFilter.projectId, opts?.signal)
        : await readAllTasks(ctx, opts?.signal);
    tasks.sort(compareTasks);
    return tasks.map(cloneTask);
  });
}

export async function getTask(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<Task | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getTask");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateTask(ctx, validId, opts?.signal);
    if (found === null) return null;
    return readTaskFile(ctx, { projectId: found.projectId, taskId: validId }, opts?.signal);
  });
}
