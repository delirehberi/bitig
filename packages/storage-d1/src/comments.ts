import { and, eq, inArray } from "drizzle-orm";
import {
  IdSchema,
  NotFoundError,
  buildComment,
  cloneComment,
  compareComments,
  parseOrThrow,
  throwIfAborted,
  type Comment,
  type CreateCommentInput,
  type OperationOptions,
} from "@bitig/core";
import { orgTaskIds, type D1Context } from "./context";
import { comments, type CommentRecord, type InsertCommentRecord } from "./schema";
import { findTaskRow } from "./tasks/queries";
import { saveTouchedTask, touchedTask } from "./tasks/touch";

export function recordToComment(row: CommentRecord): Comment {
  const comment: Comment = {
    id: row.id,
    taskId: row.taskId,
    body: row.body,
    authorType: row.authorType,
    createdAt: new Date(row.createdAt).toISOString(),
  };
  if (row.author !== null) {
    comment.author = row.author;
  }
  if (row.authorId !== null) {
    comment.authorId = row.authorId;
  }
  if (row.authorAvatarUrl !== null) {
    comment.authorAvatarUrl = row.authorAvatarUrl;
  }
  return comment;
}

export function commentToRecord(comment: Comment): InsertCommentRecord {
  return {
    id: comment.id,
    taskId: comment.taskId,
    body: comment.body,
    authorType: comment.authorType,
    author: comment.author ?? null,
    authorId: comment.authorId ?? null,
    authorAvatarUrl: comment.authorAvatarUrl ?? null,
    createdAt: Date.parse(comment.createdAt),
  };
}

export async function getComments(ctx: D1Context, taskId: string, opts?: OperationOptions): Promise<Comment[]> {
  throwIfAborted(opts?.signal);
  const validTaskId = parseOrThrow(IdSchema, taskId, "getComments");
  const rows = await ctx.db
    .select()
    .from(comments)
    .where(and(eq(comments.taskId, validTaskId), inArray(comments.taskId, orgTaskIds(ctx))))
    .all();
  throwIfAborted(opts?.signal);
  return rows.map(recordToComment).sort(compareComments).map(cloneComment);
}

export async function getComment(ctx: D1Context, id: string, opts?: OperationOptions): Promise<Comment | null> {
  throwIfAborted(opts?.signal);
  const parsed = IdSchema.safeParse(id);
  if (!parsed.success) return null;
  const row = await ctx.db
    .select()
    .from(comments)
    .where(and(eq(comments.id, parsed.data), inArray(comments.taskId, orgTaskIds(ctx))))
    .get();
  throwIfAborted(opts?.signal);
  if (!row) return null;
  return cloneComment(recordToComment(row));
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

export async function addComment(ctx: D1Context, input: CreateCommentInput, opts?: OperationOptions): Promise<Comment> {
  throwIfAborted(opts?.signal);
  const comment = buildComment(withAuthorDefaults(input, opts), ctx.deps);
  const taskRow = await findTaskRow(ctx, comment.taskId);
  throwIfAborted(opts?.signal);
  if (!taskRow) throw new NotFoundError("task", comment.taskId);
  const touched = touchedTask(ctx, taskRow, opts);

  await ctx.db.insert(comments).values(commentToRecord(comment));
  await saveTouchedTask(ctx, touched);
  throwIfAborted(opts?.signal);
  return cloneComment(comment);
}

export async function deleteComment(ctx: D1Context, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteComment");
  const deleted = await ctx.db
    .delete(comments)
    .where(and(eq(comments.id, validId), inArray(comments.taskId, orgTaskIds(ctx))))
    .returning({ id: comments.id });
  throwIfAborted(opts?.signal);
  if (deleted.length === 0) throw new NotFoundError("comment", validId);
}
