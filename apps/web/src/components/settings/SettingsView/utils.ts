import {
  defaultT3HostProjectsRoot,
  type Project,
  type ProviderHealthEntry,
  type T3ConnectionStatus,
  type T3HostConnectionStatus,
  type T3HostKind,
  type T3IdeasWorkspace,
  type T3ProjectMapping,
  type T3RemoteProject,
} from "@bitig/core";
import type { ConnectHostInput } from "./types";

const SELECTION_SEPARATOR = "::";

export const SETTINGS_TABS = [
  { id: "t3", label: "T3 Code" },
  { id: "mcp", label: "MCP Tokens" },
  { id: "hierarchy", label: "Task Hierarchy" },
  { id: "notifications", label: "Notifications" },
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

/** The tab a Home/End/arrow key moves focus to, wrapping around at either end. */
export function adjacentTab(current: SettingsTab, key: string): SettingsTab {
  const ids = SETTINGS_TABS.map((item) => item.id);
  const last = ids.length - 1;
  const index = ids.indexOf(current);
  const targets: Record<string, number> = { Home: 0, End: last, ArrowRight: (index + 1) % ids.length };
  const nextIndex = targets[key] ?? (index - 1 + ids.length) % ids.length;
  return ids[nextIndex] ?? current;
}

export function formatExpiryDate(iso: string | undefined): string {
  if (iso === undefined) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

export function hostDisplayName(host: Pick<T3HostConnectionStatus, "id" | "label" | "mcpUrl">): string {
  return host.label?.trim() ? host.label.trim() : host.mcpUrl || host.id;
}

function connectionExpiry(conn: T3ConnectionStatus, nowIso: string) {
  return {
    connectedAt: conn.connectedAt ?? nowIso,
    expiresAt: conn.expiresAt ?? nowIso,
    expiresInDays: conn.expiresInDays ?? 0,
    expiringSoon: Boolean(conn.expiringSoon),
    expired: Boolean(conn.expired),
  };
}

export function synthesizeHostFromConnection(conn: T3ConnectionStatus): T3HostConnectionStatus | null {
  if (!conn.connected) return null;
  const kind: T3HostKind = conn.kind ?? "user";
  return {
    id: conn.id ?? "default",
    ...(conn.label ? { label: conn.label } : {}),
    kind,
    projectsRoot: conn.projectsRoot ?? defaultT3HostProjectsRoot(kind),
    connected: true,
    mcpUrl: conn.mcpUrl ?? "",
    issuer: conn.issuer ?? "",
    ...(conn.scope ? { scope: conn.scope } : {}),
    ...connectionExpiry(conn, new Date().toISOString()),
  };
}

export function connectRequest(input: ConnectHostInput, mcpUrl: string) {
  const label = input.label.trim();
  return {
    mcpUrl,
    ...(label ? { label } : {}),
    kind: input.kind,
    projectsRoot: input.projectsRoot.trim() || defaultT3HostProjectsRoot(input.kind),
  };
}

export function reauthoriseRequest(host: T3HostConnectionStatus) {
  return {
    mcpUrl: host.mcpUrl,
    ...(host.id !== "default" ? { hostId: host.id } : {}),
    ...(host.label ? { label: host.label } : {}),
    kind: host.kind,
    projectsRoot: host.projectsRoot,
  };
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function providerHealthEntryKey(
  entry: Pick<ProviderHealthEntry, "hostId" | "providerInstanceId" | "pool">,
): string {
  return `${entry.hostId}::${entry.providerInstanceId}::${entry.pool}`;
}

/** The `<option>` value for a T3 project on a host. */
export function encodeSelection(hostId: string, t3ProjectId: string): string {
  return `${hostId}${SELECTION_SEPARATOR}${t3ProjectId}`;
}

/** Splits an `<option>` value; a value without a host belongs to `fallbackHostId`. */
export function decodeSelection(encoded: string, fallbackHostId: string | undefined) {
  const separatorIdx = encoded.indexOf(SELECTION_SEPARATOR);
  if (separatorIdx < 0) return { hostId: fallbackHostId, t3ProjectId: encoded };
  return {
    hostId: encoded.slice(0, separatorIdx),
    t3ProjectId: encoded.slice(separatorIdx + SELECTION_SEPARATOR.length),
  };
}

export function remoteProjectTitle(remote: T3RemoteProject | undefined, t3ProjectId: string): string {
  return remote?.displayName ?? remote?.title ?? t3ProjectId;
}

export function findRemoteProject(
  remoteProjectsByHost: Record<string, T3RemoteProject[]>,
  hostId: string | undefined,
  t3ProjectId: string,
): T3RemoteProject | undefined {
  const hostProjects = hostId ? (remoteProjectsByHost[hostId] ?? []) : [];
  return hostProjects.find((p) => p.id === t3ProjectId);
}

export function isListedRemoteProject(
  hosts: readonly T3HostConnectionStatus[],
  remoteProjectsByHost: Record<string, T3RemoteProject[]>,
  t3ProjectId: string,
): boolean {
  return hosts.some((h) => (remoteProjectsByHost[h.id] ?? []).some((rp) => rp.id === t3ProjectId));
}

export function ideasWorkspaceValue(ideasWorkspace: T3IdeasWorkspace | null): string {
  return ideasWorkspace ? encodeSelection(ideasWorkspace.hostId, ideasWorkspace.t3ProjectId) : "";
}

export function resolveHostForMapping(
  hosts: readonly T3HostConnectionStatus[],
  mapping: T3ProjectMapping | undefined,
): T3HostConnectionStatus | undefined {
  if (!mapping) return undefined;
  if (mapping.hostId) {
    return hosts.find((h) => h.id === mapping.hostId);
  }
  return hosts.length === 1 ? hosts[0] : undefined;
}

export function mappingSelectValue(
  hosts: readonly T3HostConnectionStatus[],
  mapping: T3ProjectMapping | undefined,
): string {
  if (!mapping) return "";
  const hostId = resolveHostForMapping(hosts, mapping)?.id ?? mapping.hostId ?? hosts[0]?.id ?? "default";
  return encodeSelection(hostId, mapping.t3ProjectId);
}

export function projectsBoundToHost(
  host: T3HostConnectionStatus,
  options: {
    readonly hostCount: number;
    readonly projects: readonly Project[];
    readonly mappings: readonly T3ProjectMapping[];
  },
): Project[] {
  return options.projects.filter((project) => {
    const m = options.mappings.find((item) => item.projectId === project.id);
    if (!m) return false;
    return m.hostId === host.id || (!m.hostId && options.hostCount === 1);
  });
}
