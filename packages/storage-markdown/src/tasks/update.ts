import {
  IdSchema,
  applyTaskPatch,
  assertTaskContainment,
  assertTaskDependencies,
  assertTaskProjectMoveAllowed,
  hasNewDependencies,
  nextTaskNumber,
  parseOrThrow,
  renumberTask,
  throwIfAborted,
  withTaskAttachmentCount,
  withTaskCommentCount,
  type OperationOptions,
  type Task,
  type UpdateTaskInput,
} from "@bitig/core";
import { readTaskAttachmentsWithContent, writeAttachmentsWithContent } from "../attachments/files";
import { readTaskCheckpoints, writeCheckpoints } from "../checkpoints";
import { readTaskComments, writeComments } from "../comments";
import { locked, userIdentity, type MarkdownContext, type Signal } from "../context";
import { encodeTask } from "../format/codec";
import { attachmentsDirPath, checkpointsDirPath, commentsDirPath, taskFilePath } from "../layout";
import { requireTask, type TaskLocation } from "./locate";
import { readAllTasks, readProjectTasks, withTaskCounts } from "./read";
import { assertProjectExists } from "./write";

interface TaskChange {
  readonly existing: Task;
  readonly next: Task;
}

async function assertChangeValid(ctx: MarkdownContext, { existing, next }: TaskChange, signal: Signal): Promise<void> {
  const movedProject = next.projectId !== existing.projectId;
  if (movedProject) await assertProjectExists(ctx, next.projectId, signal);

  const changedHierarchy = movedProject || next.parentId !== existing.parentId;
  const addsDependencies = hasNewDependencies(existing, next);
  if (!changedHierarchy && !addsDependencies) return;
  const allTasks = await readAllTasks(ctx, signal);
  if (movedProject) assertTaskProjectMoveAllowed(existing, next.projectId, allTasks, "updateTask");
  if (changedHierarchy) assertTaskContainment(next, allTasks, "updateTask");
  if (addsDependencies) assertTaskDependencies(next, allTasks, "updateTask");
}

/** Rewrites the task under its new project, taking its comments, checkpoints, and attachments with it. */
async function moveTask(
  ctx: MarkdownContext,
  { existing, next: patched, location }: TaskChange & { location: TaskLocation },
  signal: Signal,
): Promise<Task> {
  const targetTasks = await readProjectTasks(ctx, patched.projectId, signal);
  const next = renumberTask(patched, nextTaskNumber(targetTasks));
  const source = { projectId: existing.projectId, taskId: existing.id };

  await ctx.fs.writeTextAtomic(taskFilePath(next.projectId, next.id), encodeTask(next), { signal });
  // Copy comments, checkpoints, and attachments before removing anything, so a failure never loses one.
  const comments = await readTaskComments(ctx, source, signal);
  await writeComments(ctx, { projectId: next.projectId, comments }, signal);
  const checkpoints = await readTaskCheckpoints(ctx, source, signal);
  await writeCheckpoints(ctx, { projectId: next.projectId, checkpoints }, signal);
  const attachments = await readTaskAttachmentsWithContent(ctx, source, signal);
  await writeAttachmentsWithContent(ctx, { projectId: next.projectId, attachments }, signal);
  await ctx.fs.removeFile(location.filePath, { signal });
  await ctx.fs.removeDir(commentsDirPath(source.projectId, source.taskId), { signal });
  await ctx.fs.removeDir(checkpointsDirPath(source.projectId, source.taskId), { signal });
  await ctx.fs.removeDir(attachmentsDirPath(source.projectId, source.taskId), { signal });
  return withTaskAttachmentCount(withTaskCommentCount(next, comments.length), attachments.length);
}

export async function updateTask(
  ctx: MarkdownContext,
  { id, patch }: { id: string; patch: UpdateTaskInput },
  opts?: OperationOptions,
): Promise<Task> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateTask");
  const signal = opts?.signal;

  return locked(ctx, signal, async () => {
    const { location, task: existing } = await requireTask(ctx, validId, signal);
    const identity = userIdentity(opts);
    const next = applyTaskPatch({
      task: existing,
      patch: patch,
      now: ctx.deps.clock(),
      actor: opts?.actor,
      overrideBlockedBy: opts?.overrideBlockedBy,
      user: identity,
    });
    await assertChangeValid(ctx, { existing, next }, signal);

    if (next.projectId !== existing.projectId) return moveTask(ctx, { existing, next, location }, signal);
    await ctx.fs.writeTextAtomic(location.filePath, encodeTask(next), { signal });
    return withTaskCounts(ctx, { projectId: existing.projectId, task: next }, signal);
  });
}
