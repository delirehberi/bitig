import {
  CreateTaskInputSchema,
  IdSchema,
  TaskFilterSchema,
  UpdateTaskInputSchema,
  parseOrThrow,
  throwIfAborted,
  type CreateTaskInput,
  type OperationOptions,
  type Task,
  type TaskFilter,
  type UpdateTaskInput,
} from "@bitig/core";
import { CREATED_STATUSES, HTTP_NOT_FOUND, assertResponse, jsonBody, parseJsonResponse, type ApiClient } from "./http";

const taskPath = (id: string): string => `/api/tasks/${encodeURIComponent(id)}`;

/**
 * Asks the server to let a person's status change through despite unfinished dependencies. The
 * server finds and logs the blockers itself, so only the request travels.
 */
function overrideQuery(opts: OperationOptions | undefined): string {
  return opts?.overrideBlockedBy !== undefined && opts.overrideBlockedBy.length > 0 ? "?overrideBlocked=true" : "";
}

export async function getTasks(client: ApiClient, filter?: TaskFilter, opts?: OperationOptions): Promise<Task[]> {
  throwIfAborted(opts?.signal);
  const validFilter = filter ? parseOrThrow(TaskFilterSchema, filter, "getTasks filter") : undefined;
  const query = validFilter?.projectId ? `?projectId=${encodeURIComponent(validFilter.projectId)}` : "";
  const res = await client.request(`/api/tasks${query}`, { method: "GET" }, opts);
  await assertResponse(res, { failure: "Failed to get tasks" });
  return parseJsonResponse<Task[]>(res);
}

export async function getTask(client: ApiClient, id: string, opts?: OperationOptions): Promise<Task | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getTask id");
  const res = await client.request(taskPath(validId), { method: "GET" }, opts);
  if (res.status === HTTP_NOT_FOUND) return null;
  await assertResponse(res, { failure: `Failed to get task ${id}` });
  return parseJsonResponse<Task>(res);
}

export async function saveTask(client: ApiClient, input: CreateTaskInput, opts?: OperationOptions): Promise<Task> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(CreateTaskInputSchema, input, "saveTask");
  const res = await client.request("/api/tasks", jsonBody("POST", validated), opts);
  await assertResponse(res, {
    failure: "Failed to save task",
    notFound: ["project", input.projectId],
    invalid: "saveTask",
    status: CREATED_STATUSES,
  });
  return parseJsonResponse<Task>(res);
}

export async function updateTask(
  client: ApiClient,
  { id, patch }: { id: string; patch: UpdateTaskInput },
  opts?: OperationOptions,
): Promise<Task> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateTask id");
  const validated = parseOrThrow(UpdateTaskInputSchema, patch, "updateTask");
  const path = `${taskPath(validId)}${overrideQuery(opts)}`;
  const res = await client.request(path, jsonBody("PATCH", validated), opts);
  await assertResponse(res, {
    failure: `Failed to update task ${id}`,
    notFound: [patch.projectId ? "project" : "task", id],
    invalid: "updateTask",
  });
  return parseJsonResponse<Task>(res);
}

export async function deleteTask(client: ApiClient, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteTask id");
  const res = await client.request(taskPath(validId), { method: "DELETE" }, opts);
  await assertResponse(res, { failure: `Failed to delete task ${id}`, notFound: ["task", id], invalid: "deleteTask" });
}

export async function completeTask(client: ApiClient, id: string, opts?: OperationOptions): Promise<Task> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "completeTask id");
  const path = `${taskPath(validId)}/complete${overrideQuery(opts)}`;
  const res = await client.request(path, { method: "POST" }, opts);
  await assertResponse(res, {
    failure: `Failed to complete task ${id}`,
    notFound: ["task", id],
    invalid: "completeTask",
  });
  return parseJsonResponse<Task>(res);
}
