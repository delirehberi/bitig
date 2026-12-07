import {
  BackupBundleSchema,
  IdSchema,
  ProjectBundleSchema,
  ProjectSchema,
  parseOrThrow,
  throwIfAborted,
  type BackupBundle,
  type OperationOptions,
  type Project,
  type ProjectBundle,
} from "@bitig/core";
import { CREATED_STATUSES, assertResponse, jsonBody, parseJsonResponse, type ApiClient } from "./http";

export async function exportProject(client: ApiClient, id: string, opts?: OperationOptions): Promise<ProjectBundle> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "exportProject id");
  const path = `/api/projects/${encodeURIComponent(validId)}/export`;
  const res = await client.request(path, { method: "GET" }, opts);
  await assertResponse(res, { failure: `Failed to export project ${id}`, notFound: ["project", id] });
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(ProjectBundleSchema, data, "exportProject response");
}

export async function importProject(
  client: ApiClient,
  bundle: ProjectBundle,
  opts?: OperationOptions,
): Promise<Project> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(ProjectBundleSchema, bundle, "importProject");
  const res = await client.request("/api/projects/import", jsonBody("POST", validated), opts);
  await assertResponse(res, {
    failure: "Failed to import project",
    invalid: "importProject",
    status: CREATED_STATUSES,
  });
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(ProjectSchema, data, "importProject response");
}

export async function exportAll(client: ApiClient, opts?: OperationOptions): Promise<BackupBundle> {
  throwIfAborted(opts?.signal);
  const res = await client.request("/api/backup", { method: "GET" }, opts);
  await assertResponse(res, { failure: "Failed to export backup" });
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(BackupBundleSchema, data, "exportAll response");
}

export async function importBackup(client: ApiClient, backup: BackupBundle, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(BackupBundleSchema, backup, "importBackup");
  const res = await client.request("/api/backup/restore", jsonBody("POST", validated), opts);
  await assertResponse(res, { failure: "Failed to restore backup", invalid: "importBackup" });
}
