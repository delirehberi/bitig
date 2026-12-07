import type {
  HostFolderCheckResult,
  T3IdeasWorkspace,
  T3ProjectMapping,
  UpsertT3IdeasWorkspaceInput,
} from "@bitig/core";
import { baseHeaders, jsonHeaders, parseErrorMessage, T3ApiError } from "./shared";

export async function fetchT3ProjectMappings(signal?: AbortSignal): Promise<T3ProjectMapping[]> {
  const response = await fetch("/api/t3/mappings", {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 mappings"));
  }
  const body = (await response.json()) as { mappings?: T3ProjectMapping[] } | T3ProjectMapping[] | null;
  if (Array.isArray(body)) return body;
  return Array.isArray(body?.mappings) ? body.mappings : [];
}

export async function saveT3ProjectMapping(
  projectId: string,
  input: { t3ProjectId: string; t3ProjectTitle: string; hostId?: string; workspaceRoot?: string },
): Promise<T3ProjectMapping> {
  const response = await fetch(`/api/t3/mappings/${encodeURIComponent(projectId)}`, {
    method: "PUT",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not save project mapping"));
  }
  return (await response.json()) as T3ProjectMapping;
}

export async function deleteT3ProjectMapping(projectId: string): Promise<void> {
  const response = await fetch(`/api/t3/mappings/${encodeURIComponent(projectId)}`, {
    method: "DELETE",
    headers: baseHeaders(),
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not remove project mapping"));
  }
}

export interface RegisterHostFolderResponse {
  readonly mapping: T3ProjectMapping;
  /** False when the folder was already registered in T3 and only linked. */
  readonly created: boolean;
}

function hostFolderPath(projectId: string): string {
  return `/api/t3/projects/${encodeURIComponent(projectId)}/host-folder`;
}

/** Registers an existing folder on the T3 host as the project's T3 project (#BIT-148, #BIT-151). Owner only. */
export async function registerT3HostFolder(
  projectId: string,
  workspaceRoot: string,
  signal?: AbortSignal,
  hostId?: string,
): Promise<RegisterHostFolderResponse> {
  const response = await fetch(hostFolderPath(projectId), {
    method: "PUT",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify({ workspaceRoot, ...(hostId ? { hostId } : {}) }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not register the folder in T3"));
  }
  return (await response.json()) as RegisterHostFolderResponse;
}

/**
 * Unregisters the project's T3 project and removes the link. The folder stays on the host.
 * `force` is needed when the T3 project still has threads.
 */
export async function unregisterT3HostFolder(
  projectId: string,
  options?: { readonly force?: boolean; readonly signal?: AbortSignal },
): Promise<{ readonly unregistered: boolean }> {
  const query = options?.force ? "?force=true" : "";
  const response = await fetch(`${hostFolderPath(projectId)}${query}`, {
    method: "DELETE",
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not unregister the folder in T3"));
  }
  return (await response.json()) as { unregistered: boolean };
}

/** Whether a folder is already registered in T3, and which Bitig project uses it. Owner only. */
export async function checkT3HostFolder(
  workspaceRoot: string,
  signal?: AbortSignal,
  hostId?: string,
): Promise<HostFolderCheckResult> {
  const response = await fetch("/api/t3/host-folders/check", {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify({ workspaceRoot, ...(hostId ? { hostId } : {}) }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not check the folder in T3"));
  }
  return (await response.json()) as HostFolderCheckResult;
}

export async function fetchT3IdeasWorkspace(signal?: AbortSignal): Promise<T3IdeasWorkspace | null> {
  const response = await fetch("/api/t3/ideas-workspace", {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load the ideas workspace"));
  }
  const body = (await response.json()) as { workspace?: T3IdeasWorkspace | null } | null;
  return body?.workspace ?? null;
}

export async function saveT3IdeasWorkspace(input: UpsertT3IdeasWorkspaceInput): Promise<T3IdeasWorkspace> {
  const response = await fetch("/api/t3/ideas-workspace", {
    method: "PUT",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not save the ideas workspace"));
  }
  return (await response.json()) as T3IdeasWorkspace;
}

export async function deleteT3IdeasWorkspace(): Promise<void> {
  const response = await fetch("/api/t3/ideas-workspace", {
    method: "DELETE",
    headers: baseHeaders(),
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not remove the ideas workspace"));
  }
}
