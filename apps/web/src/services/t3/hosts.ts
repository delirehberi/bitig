import type {
  ProviderHealthEntry,
  T3ConnectionStatus,
  T3HostConnectionStatus,
  T3ModelCapability,
  T3RemoteProject,
  T3StartOAuthInput,
  UpdateT3HostInput,
} from "@bitig/core";
import { baseHeaders, hostQueryFor, jsonHeaders, parseErrorMessage, T3ApiError } from "./shared";

export async function fetchT3Connection(
  signal?: AbortSignal,
  context?: { projectId?: string; taskId?: string; hostId?: string },
): Promise<T3ConnectionStatus> {
  const query = new URLSearchParams(context);
  const response = await fetch(`/api/t3/connection${query.size ? `?${query.toString()}` : ""}`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 connection"));
  }
  return (await response.json()) as T3ConnectionStatus;
}

/** Lists all connected T3 hosts for the current organisation (#BIT-147, #BIT-152). */
export async function fetchT3Hosts(signal?: AbortSignal): Promise<T3HostConnectionStatus[]> {
  const response = await fetch("/api/t3/hosts", {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 hosts"));
  }
  const body = (await response.json()) as { hosts?: T3HostConnectionStatus[] } | T3HostConnectionStatus[] | null;
  if (Array.isArray(body)) return body;
  return Array.isArray(body?.hosts) ? body.hosts : [];
}

/** Reads a single T3 host connection status (#BIT-147). */
export async function fetchT3Host(hostId: string, signal?: AbortSignal): Promise<T3HostConnectionStatus> {
  const response = await fetch(`/api/t3/hosts/${encodeURIComponent(hostId)}`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 host"));
  }
  return (await response.json()) as T3HostConnectionStatus;
}

/** Updates a T3 host's label, kind, or projects root (#BIT-147, #BIT-152). Owner only. */
export async function updateT3Host(
  hostId: string,
  input: UpdateT3HostInput,
  signal?: AbortSignal,
): Promise<T3HostConnectionStatus> {
  const response = await fetch(`/api/t3/hosts/${encodeURIComponent(hostId)}`, {
    method: "PATCH",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not update T3 host"));
  }
  return (await response.json()) as T3HostConnectionStatus;
}

/** Disconnects a specific T3 host (#BIT-147, #BIT-152). Refused with 409 while sessions run. Owner only. */
export async function disconnectT3Host(hostId: string, signal?: AbortSignal): Promise<void> {
  const response = await fetch(`/api/t3/hosts/${encodeURIComponent(hostId)}`, {
    method: "DELETE",
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not disconnect T3 host"));
  }
}

export async function startT3OAuth(
  input: string | T3StartOAuthInput,
): Promise<{ authorizationUrl: string; state: string }> {
  const payload: T3StartOAuthInput = typeof input === "string" ? { mcpUrl: input } : input;
  const response = await fetch("/api/t3/oauth/start", {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not start T3 OAuth"));
  }
  return (await response.json()) as { authorizationUrl: string; state: string };
}

export async function disconnectT3(): Promise<void> {
  const response = await fetch("/api/t3/connection", {
    method: "DELETE",
    headers: baseHeaders(),
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not disconnect T3"));
  }
}

export async function fetchT3RemoteProjects(signal?: AbortSignal, hostId?: string): Promise<T3RemoteProject[]> {
  const response = await fetch(`/api/t3/projects${hostQueryFor(hostId)}`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 projects"));
  }
  const body = (await response.json()) as { projects?: T3RemoteProject[] } | T3RemoteProject[] | null;
  if (Array.isArray(body)) return body;
  return Array.isArray(body?.projects) ? body.projects : [];
}

export async function fetchT3Capabilities(
  signal?: AbortSignal,
  context?: { projectId?: string; taskId?: string; hostId?: string },
): Promise<T3ModelCapability[]> {
  const query = new URLSearchParams(context);
  const response = await fetch(`/api/t3/capabilities${query.size ? `?${query.toString()}` : ""}`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 capabilities"));
  }
  const body = (await response.json()) as { capabilities: T3ModelCapability[] };
  return body.capabilities;
}

/** Lists active (unexpired) provider health entries (`limited` / `degraded`) per host (#BIT-301). */
export async function fetchT3ProviderHealth(
  signal?: AbortSignal,
  hostId?: string,
): Promise<ProviderHealthEntry[]> {
  const response = await fetch(`/api/t3/provider-health${hostQueryFor(hostId)}`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load provider health"));
  }
  const body = (await response.json()) as { entries?: ProviderHealthEntry[] } | null;
  return Array.isArray(body?.entries) ? body.entries : [];
}

/** Clears provider health entries for a host + provider instance (owner only, #BIT-301). */
export async function clearT3ProviderHealth(
  hostId: string,
  providerInstanceId: string,
  pool?: string,
): Promise<void> {
  const query = pool ? `?pool=${encodeURIComponent(pool)}` : "";
  const response = await fetch(
    `/api/t3/hosts/${encodeURIComponent(hostId)}/provider-health/${encodeURIComponent(providerInstanceId)}${query}`,
    {
      method: "DELETE",
      headers: baseHeaders(),
      credentials: "same-origin",
    },
  );
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not clear provider health"));
  }
}
