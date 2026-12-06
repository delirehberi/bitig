import {
  CommentSchema,
  CreateCommentInputSchema,
  IdSchema,
  parseOrThrow,
  throwIfAborted,
  type Comment,
  type CreateCommentInput,
  type OperationOptions,
} from "@bitig/core";
import { CREATED_STATUSES, assertResponse, jsonBody, parseJsonResponse, type ApiClient } from "./http";

export async function getComments(client: ApiClient, taskId: string, opts?: OperationOptions): Promise<Comment[]> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, taskId, "getComments taskId");
  const path = `/api/tasks/${encodeURIComponent(validId)}/comments`;
  const res = await client.request(path, { method: "GET" }, opts);
  await assertResponse(res, { failure: `Failed to get comments of task ${taskId}` });
  return parseJsonResponse<Comment[]>(res);
}

export async function addComment(
  client: ApiClient,
  input: CreateCommentInput,
  opts?: OperationOptions,
): Promise<Comment> {
  throwIfAborted(opts?.signal);
  const { taskId, ...validated } = parseOrThrow(CreateCommentInputSchema, input, "addComment");
  const path = `/api/tasks/${encodeURIComponent(taskId)}/comments`;
  const res = await client.request(path, jsonBody("POST", validated), opts);
  await assertResponse(res, {
    failure: "Failed to add comment",
    notFound: ["task", taskId],
    invalid: "addComment",
    status: CREATED_STATUSES,
  });
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(CommentSchema, data, "addComment response");
}

export async function deleteComment(client: ApiClient, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteComment id");
  const res = await client.request(`/api/comments/${encodeURIComponent(validId)}`, { method: "DELETE" }, opts);
  await assertResponse(res, { failure: `Failed to delete comment ${id}`, notFound: ["comment", id] });
}
