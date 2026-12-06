import {
  CheckpointSchema,
  IdSchema,
  SaveCheckpointInputSchema,
  parseOrThrow,
  throwIfAborted,
  type Checkpoint,
  type OperationOptions,
  type SaveCheckpointInput,
} from "@bitig/core";
import { assertResponse, jsonBody, parseJsonResponse, type ApiClient } from "./http";

export async function getCheckpoints(
  client: ApiClient,
  taskId: string,
  opts?: OperationOptions,
): Promise<Checkpoint[]> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, taskId, "getCheckpoints taskId");
  const path = `/api/tasks/${encodeURIComponent(validId)}/checkpoints`;
  const res = await client.request(path, { method: "GET" }, opts);
  await assertResponse(res, { failure: `Failed to get checkpoints of task ${taskId}` });
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(CheckpointSchema.array(), data, "getCheckpoints response");
}

export async function saveCheckpoint(
  client: ApiClient,
  input: SaveCheckpointInput,
  opts?: OperationOptions,
): Promise<Checkpoint> {
  throwIfAborted(opts?.signal);
  const { taskId, stepIndex, ...validated } = parseOrThrow(SaveCheckpointInputSchema, input, "saveCheckpoint");
  const path = `/api/tasks/${encodeURIComponent(taskId)}/checkpoints/${String(stepIndex)}`;
  const res = await client.request(path, jsonBody("PUT", validated), opts);
  await assertResponse(res, {
    failure: "Failed to save checkpoint",
    notFound: ["task", taskId],
    invalid: "saveCheckpoint",
  });
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(CheckpointSchema, data, "saveCheckpoint response");
}
