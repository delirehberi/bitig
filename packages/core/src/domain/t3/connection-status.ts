import { MS_PER_DAY, T3_EXPIRY_WARNING_MS } from "./constants";
import {
  defaultT3HostProjectsRoot,
  type T3ConnectionStatus,
  type T3HostConnectionStatus,
  type T3HostKind,
} from "./host";

export function computeT3ConnectionStatus(
  record: {
    readonly id?: string | null | undefined;
    readonly label?: string | null | undefined;
    readonly kind?: T3HostKind | null | undefined;
    readonly projectsRoot?: string | null | undefined;
    readonly mcpUrl: string;
    readonly issuer: string;
    readonly scope?: string | null | undefined;
    readonly connectedAt: number;
    readonly expiresAt: number;
  } | null,
  nowMs: number = Date.now(),
): T3ConnectionStatus {
  if (record === null) {
    return { connected: false };
  }
  const remainingMs = record.expiresAt - nowMs;
  const expired = remainingMs <= 0;
  const expiringSoon = !expired && remainingMs <= T3_EXPIRY_WARNING_MS;
  const expiresInDays = Math.max(0, Math.ceil(remainingMs / MS_PER_DAY));
  return {
    connected: true,
    ...(record.id ? { id: record.id } : {}),
    ...(record.label ? { label: record.label } : {}),
    ...(record.kind ? { kind: record.kind } : {}),
    ...(record.projectsRoot ? { projectsRoot: record.projectsRoot } : {}),
    mcpUrl: record.mcpUrl,
    issuer: record.issuer,
    ...(record.scope ? { scope: record.scope } : {}),
    connectedAt: new Date(record.connectedAt).toISOString(),
    expiresAt: new Date(record.expiresAt).toISOString(),
    expiresInDays,
    expiringSoon,
    expired,
  };
}

export function computeT3HostConnectionStatus(
  record: {
    readonly id: string;
    readonly label?: string | null | undefined;
    readonly kind?: T3HostKind | null | undefined;
    readonly projectsRoot?: string | null | undefined;
    readonly mcpUrl: string;
    readonly issuer: string;
    readonly scope?: string | null | undefined;
    readonly connectedAt: number;
    readonly expiresAt: number;
  },
  nowMs: number = Date.now(),
): T3HostConnectionStatus {
  const kind: T3HostKind = record.kind === "container" ? "container" : "user";
  const projectsRoot = record.projectsRoot ?? defaultT3HostProjectsRoot(kind);
  const remainingMs = record.expiresAt - nowMs;
  const expired = remainingMs <= 0;
  const expiringSoon = !expired && remainingMs <= T3_EXPIRY_WARNING_MS;
  const expiresInDays = Math.max(0, Math.ceil(remainingMs / MS_PER_DAY));
  return {
    id: record.id,
    ...(record.label ? { label: record.label } : {}),
    kind,
    projectsRoot,
    connected: true,
    mcpUrl: record.mcpUrl,
    issuer: record.issuer,
    ...(record.scope ? { scope: record.scope } : {}),
    connectedAt: new Date(record.connectedAt).toISOString(),
    expiresAt: new Date(record.expiresAt).toISOString(),
    expiresInDays,
    expiringSoon,
    expired,
  };
}
