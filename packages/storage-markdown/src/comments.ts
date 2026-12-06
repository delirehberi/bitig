import {
  IdSchema,
  NotFoundError,
  buildComment,
  cloneComment,
  compareComments,
  parseOrThrow,
  throwIfAborted,
  touchTaskEntity,
  type Comment,
  type CreateCommentInput,
  type OperationOptions,
  type Task,
} from "@bitig/core";
import { locked, userIdentity, type MarkdownContext, type Signal } from "./context";
import { decodeComment, encodeComment, encodeTask } from "./format/codec";
import { commentFilePath, commentIdFromFileName, commentsDirPath, taskIdFromCommentsDirName } from "./layout";
import { ensureDir, findInTaskDirs, listFileIds, readRecords, type RecordDir } from "./scan";
import { locateTask, requireTask } from "./tasks/locate";

interface TaskRef {
  readonly projectId: string;
  readonly taskId: string;
}

function commentDir({ projectId, taskId }: TaskRef): RecordDir<Comment> {
  return {
    dir: commentsDirPath(projectId, taskId),
    idFromFileName: commentIdFromFileName,
    filePath: (id) => commentFilePath(projectId, taskId, id),
    decode: (id, text, filePath) => decodeComment(taskId, id, text, filePath),
  };
}

/** Number of comment files stored for a task; call under the lock. */
export async function countTaskComments(ctx: MarkdownContext, ref: TaskRef, signal: Signal): Promise<number> {
  return (await listFileIds(ctx, commentDir(ref), signal)).length;
}

/** One task's comments, unsorted; call under the lock. */
export function readTaskComments(ctx: MarkdownContext, ref: TaskRef, signal: Signal): Promise<Comment[]> {
  return readRecords(ctx, commentDir(ref), signal);
}

/** Comments on `tasks` of one project, oldest first; call under the lock. */
export async function readProjectComments(
  ctx: MarkdownContext,
  { projectId, tasks }: { projectId: string; tasks: readonly Task[] },
  signal: Signal,
): Promise<Comment[]> {
  const comments: Comment[] = [];
  for (const task of tasks) {
    throwIfAborted(signal);
    comments.push(...(await readTaskComments(ctx, { projectId, taskId: task.id }, signal)));
  }
  return comments.sort(compareComments);
}

/** Writes comments into their tasks' comment directories in `projectId`; call under the lock. */
export async function writeComments(
  ctx: MarkdownContext,
  { projectId, comments }: { projectId: string; comments: readonly Comment[] },
  signal: Signal,
): Promise<void> {
  const readyDirs = new Set<string>();
  for (const comment of comments) {
    throwIfAborted(signal);
    const dir = commentsDirPath(projectId, comment.taskId);
    if (!readyDirs.has(dir)) {
      await ensureDir(ctx, dir, signal);
      readyDirs.add(dir);
    }
    await ctx.fs.writeTextAtomic(commentFilePath(projectId, comment.taskId, comment.id), encodeComment(comment), {
      signal,
    });
  }
}

export async function getComments(ctx: MarkdownContext, taskId: string, opts?: OperationOptions): Promise<Comment[]> {
  throwIfAborted(opts?.signal);
  const validTaskId = parseOrThrow(IdSchema, taskId, "getComments");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateTask(ctx, validTaskId, opts?.signal);
    if (found === null) return [];
    const ref = { projectId: found.projectId, taskId: validTaskId };
    const comments = await readTaskComments(ctx, ref, opts?.signal);
    return comments.sort(compareComments).map(cloneComment);
  });
}

/** Fills the author identity from the signed-in user when the caller did not name one. */
function withAuthorDefaults(input: CreateCommentInput, opts?: OperationOptions): CreateCommentInput {
  return {
    ...input,
    ...(opts?.userId !== undefined && input.authorId === undefined ? { authorId: opts.userId } : {}),
    ...(opts?.userAvatarUrl !== undefined && input.authorAvatarUrl === undefined
      ? { authorAvatarUrl: opts.userAvatarUrl }
      : {}),
  };
}

export async function addComment(
  ctx: MarkdownContext,
  input: CreateCommentInput,
  opts?: OperationOptions,
): Promise<Comment> {
  throwIfAborted(opts?.signal);
  const comment = buildComment(withAuthorDefaults(input, opts), ctx.deps);

  return locked(ctx, opts?.signal, async () => {
    const { location, task } = await requireTask(ctx, comment.taskId, opts?.signal);
    const touched = touchTaskEntity(task, ctx.deps.clock(), opts?.actor, userIdentity(opts));
    await writeComments(ctx, { projectId: location.projectId, comments: [comment] }, opts?.signal);
    await ctx.fs.writeTextAtomic(location.filePath, encodeTask(touched), { signal: opts?.signal });
    return cloneComment(comment);
  });
}

/** Path of the comment's file, or `null` if no task has it; call under the lock. */
function locateComment(ctx: MarkdownContext, commentId: string, signal: Signal): Promise<string | null> {
  const match = async (projectId: string, taskId: string) => {
    const filePath = commentFilePath(projectId, taskId, commentId);
    return (await ctx.fs.fileExists(filePath, { signal })) ? filePath : null;
  };
  return findInTaskDirs(ctx, { taskIdFromDirName: taskIdFromCommentsDirName, match }, signal);
}

export async function deleteComment(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteComment");

  return locked(ctx, opts?.signal, async () => {
    const filePath = await locateComment(ctx, validId, opts?.signal);
    if (filePath === null) throw new NotFoundError("comment", validId);
    await ctx.fs.removeFile(filePath, { signal: opts?.signal });
  });
}
