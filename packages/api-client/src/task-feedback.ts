/** The feedback entry behind a feedback task, outside the `StorageProvider` contract. */
import {
  IdSchema,
  MergeTaskFeedbackInputSchema,
  parseOrThrow,
  throwIfAborted,
  type OperationOptions,
} from "@bitig/core";
import { HTTP_OK, assertResponse, jsonBody, parseJsonResponse, type ApiClient } from "./http";
import type { TaskFeedbackActionResult, TaskFeedbackDetail, TaskFeedbackMergeResult } from "./types";

const feedbackPath = (taskId: string): string => `/api/tasks/${encodeURIComponent(taskId)}/feedback`;

function assertFeedbackResponse(res: Response, action: string, id: string): Promise<void> {
  return assertResponse(res, {
    failure: `Failed to ${action} ${id}`,
    notFound: ["feedback_entry", id],
    invalid: action,
    status: HTTP_OK,
  });
}

export async function getTaskFeedback(
  client: ApiClient,
  taskId: string,
  opts?: OperationOptions,
): Promise<TaskFeedbackDetail> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, taskId, "getTaskFeedback taskId");
  const res = await client.request(feedbackPath(validId), { method: "GET" }, opts);
  await assertFeedbackResponse(res, "load task feedback", validId);
  return parseJsonResponse<TaskFeedbackDetail>(res);
}

export async function mergeTaskFeedback(
  client: ApiClient,
  { taskId, targetTaskId }: { taskId: string; targetTaskId: string },
  opts?: OperationOptions,
): Promise<TaskFeedbackMergeResult> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, taskId, "mergeTaskFeedback taskId");
  const body = parseOrThrow(MergeTaskFeedbackInputSchema, { taskId: targetTaskId }, "mergeTaskFeedback target");
  const res = await client.request(`${feedbackPath(validId)}/merge`, jsonBody("POST", body), opts);
  await assertFeedbackResponse(res, "merge task feedback", validId);
  return parseJsonResponse<TaskFeedbackMergeResult>(res);
}

const ACTION_DESCRIPTIONS = {
  reject: "reject task feedback",
  spam: "mark task feedback as spam",
} as const;

export async function postTaskFeedbackAction(
  client: ApiClient,
  { taskId, action }: { taskId: string; action: keyof typeof ACTION_DESCRIPTIONS },
  opts?: OperationOptions,
): Promise<TaskFeedbackActionResult> {
  throwIfAborted(opts?.signal);
  const description = ACTION_DESCRIPTIONS[action];
  const validId = parseOrThrow(IdSchema, taskId, `${description} taskId`);
  const res = await client.request(`${feedbackPath(validId)}/${action}`, { method: "POST" }, opts);
  await assertFeedbackResponse(res, description, validId);
  return parseJsonResponse<TaskFeedbackActionResult>(res);
}
