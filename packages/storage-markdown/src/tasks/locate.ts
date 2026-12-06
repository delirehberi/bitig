import { NotFoundError, StorageError, throwIfAborted, type Task } from "@bitig/core";
import type { MarkdownContext, Signal } from "../context";
import { decodeTask } from "../format/codec";
import { taskFilePath } from "../layout";
import { listProjectIds } from "../scan";

export interface TaskLocation {
  readonly projectId: string;
  readonly filePath: string;
}

export async function locateTask(ctx: MarkdownContext, taskId: string, signal: Signal): Promise<TaskLocation | null> {
  let match: TaskLocation | null = null;
  for (const projectId of await listProjectIds(ctx, signal)) {
    throwIfAborted(signal);
    const filePath = taskFilePath(projectId, taskId);
    if (!(await ctx.fs.fileExists(filePath, { signal }))) continue;
    if (match !== null) {
      throw new StorageError("corrupt", `Duplicate task ID ${taskId} found in multiple projects`, {
        location: `${match.filePath} and ${filePath}`,
      });
    }
    match = { projectId, filePath };
  }
  return match;
}

/** The stored task and where it lives, or `NotFoundError`; call under the lock. */
export async function requireTask(
  ctx: MarkdownContext,
  taskId: string,
  signal: Signal,
): Promise<{ location: TaskLocation; task: Task }> {
  const location = await locateTask(ctx, taskId, signal);
  if (location === null) throw new NotFoundError("task", taskId);
  const text = await ctx.fs.readText(location.filePath, { signal });
  if (text === null) throw new NotFoundError("task", taskId);
  return { location, task: decodeTask(location.projectId, taskId, text, location.filePath) };
}
