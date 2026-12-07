import {
  CreateProjectInputSchema,
  IdSchema,
  UpdateProjectInputSchema,
  parseOrThrow,
  throwIfAborted,
  type CreateProjectInput,
  type OperationOptions,
  type Project,
  type UpdateProjectInput,
} from "@bitig/core";
import { CREATED_STATUSES, HTTP_NOT_FOUND, assertResponse, jsonBody, parseJsonResponse, type ApiClient } from "./http";

const projectPath = (id: string): string => `/api/projects/${encodeURIComponent(id)}`;

export async function getProjects(client: ApiClient, opts?: OperationOptions): Promise<Project[]> {
  throwIfAborted(opts?.signal);
  const res = await client.request("/api/projects", { method: "GET" }, opts);
  await assertResponse(res, { failure: "Failed to get projects" });
  return parseJsonResponse<Project[]>(res);
}

export async function getProject(client: ApiClient, id: string, opts?: OperationOptions): Promise<Project | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getProject id");
  const res = await client.request(projectPath(validId), { method: "GET" }, opts);
  if (res.status === HTTP_NOT_FOUND) return null;
  await assertResponse(res, { failure: `Failed to get project ${id}` });
  return parseJsonResponse<Project>(res);
}

export async function createProject(
  client: ApiClient,
  input: CreateProjectInput,
  opts?: OperationOptions,
): Promise<Project> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(CreateProjectInputSchema, input, "createProject");
  const res = await client.request("/api/projects", jsonBody("POST", validated), opts);
  await assertResponse(res, {
    failure: "Failed to create project",
    invalid: "createProject",
    status: CREATED_STATUSES,
  });
  return parseJsonResponse<Project>(res);
}

export async function updateProject(
  client: ApiClient,
  { id, patch }: { id: string; patch: UpdateProjectInput },
  opts?: OperationOptions,
): Promise<Project> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateProject id");
  const validated = parseOrThrow(UpdateProjectInputSchema, patch, "updateProject");
  const res = await client.request(projectPath(validId), jsonBody("PATCH", validated), opts);
  await assertResponse(res, {
    failure: `Failed to update project ${id}`,
    notFound: ["project", id],
    invalid: "updateProject",
  });
  return parseJsonResponse<Project>(res);
}

export async function deleteProject(client: ApiClient, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteProject id");
  const res = await client.request(projectPath(validId), { method: "DELETE" }, opts);
  await assertResponse(res, { failure: `Failed to delete project ${id}`, notFound: ["project", id] });
}
