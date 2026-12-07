import type { CreateCommentInput, Comment } from "../types";
import type { RuntimeDeps } from "../../runtime/ids";
import { parseOrThrow } from "../errors";
import { CreateCommentInputSchema, CommentSchema } from "../schemas";
import { toTimestamp } from "../../runtime/ids";

export function buildComment(input: CreateCommentInput, deps: RuntimeDeps): Comment {
  const parsed = parseOrThrow(CreateCommentInputSchema, input, "addComment");
  const comment: Comment = {
    id: deps.generateId(),
    taskId: parsed.taskId,
    body: parsed.body,
    authorType: parsed.authorType,
    createdAt: toTimestamp(deps.clock()),
  };
  if (parsed.author !== undefined) comment.author = parsed.author;
  if (parsed.authorId !== undefined) comment.authorId = parsed.authorId;
  if (parsed.authorAvatarUrl !== undefined) comment.authorAvatarUrl = parsed.authorAvatarUrl;
  return parseOrThrow(CommentSchema, comment, "addComment result");
}

/** Comments carry no nested data, so a shallow copy is a full one. */
export function cloneComment(comment: Comment): Comment {
  return { ...comment };
}

/** Comments are listed oldest first, with `id` as a stable tiebreaker. */
export function compareComments(a: Comment, b: Comment): number {
  if (a.createdAt !== b.createdAt) return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
