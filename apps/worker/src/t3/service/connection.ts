import type { T3ConnectionRecord, T3D1Store } from "@bitig/storage-d1";
import {
  computeT3ConnectionStatus,
  computeT3HostConnectionStatus,
  type T3ConnectionStatus,
  type T3HostConnectionStatus,
  ValidationError,
} from "@bitig/core";
import { T3McpClient, T3McpError } from "../client";
import { decryptT3Token } from "../crypto";
import { makeValidationIssue, type T3ServiceDeps } from "./deps";

export async function getT3ConnectionStatus(
  store: T3D1Store,
  now = Date.now(),
  hostId?: string,
): Promise<T3ConnectionStatus> {
  const connection = await store.getConnection(hostId);
  return computeT3ConnectionStatus(
    connection
      ? {
          id: connection.id,
          label: connection.label,
          kind: connection.kind,
          projectsRoot: connection.projectsRoot,
          mcpUrl: connection.mcpUrl,
          issuer: connection.issuer,
          scope: connection.scope,
          connectedAt: connection.connectedAt,
          expiresAt: connection.expiresAt,
        }
      : null,
    now,
  );
}

export async function listT3HostConnectionStatuses(
  store: T3D1Store,
  now = Date.now(),
): Promise<T3HostConnectionStatus[]> {
  const connections = await store.listConnections();
  return connections.map((connection) => computeT3HostConnectionStatus(connection, now));
}

const EXPIRED_T3_TOKEN_MESSAGE =
  "The T3 Code OAuth token has expired. Reconnect in Settings before starting or controlling a thread.";

export async function requireT3ConnectionForQueue(deps: {
  store: T3D1Store;
  encryptionKey: string;
  hostId?: string | undefined;
}): Promise<T3ConnectionRecord> {
  if (!deps.encryptionKey) {
    makeValidationIssue(
      "t3Connection",
      "T3_ENCRYPTION_KEY is not configured on this Worker; cannot use T3 integration",
    );
  }
  const connection = await deps.store.getConnection(deps.hostId);
  if (!connection) {
    makeValidationIssue(
      "t3Connection",
      deps.hostId
        ? `T3 Code host "${deps.hostId}" is not connected. Reconnect it in Settings first.`
        : "No T3 Code host is connected. Connect one in Settings first.",
    );
  }
  return connection;
}

export async function resolveActiveT3ConnectionAndClient(deps: {
  store: T3D1Store;
  encryptionKey: string;
  hostId?: string | undefined;
  fetchFn?: typeof fetch | undefined;
  now?: number | undefined;
}): Promise<{ connection: T3ConnectionRecord; client: T3McpClient }> {
  const connection = await requireT3ConnectionForQueue({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: deps.hostId,
  });
  const now = deps.now ?? Date.now();
  if (connection.expiresAt <= now) {
    makeValidationIssue("t3Connection", `T3 host "${connection.id}": ${EXPIRED_T3_TOKEN_MESSAGE}`);
  }
  const accessToken = await decryptT3Token(
    {
      ciphertext: connection.encryptedAccessToken,
      iv: connection.tokenIv,
    },
    deps.encryptionKey,
  );
  return {
    connection,
    client: new T3McpClient({
      hostId: connection.id,
      mcpUrl: connection.mcpUrl,
      accessToken,
      fetchFn: deps.fetchFn,
    }),
  };
}

export async function createActiveT3McpClient(deps: {
  store: T3D1Store;
  encryptionKey: string;
  hostId?: string | undefined;
  fetchFn?: typeof fetch | undefined;
  now?: number | undefined;
}): Promise<T3McpClient> {
  const { client } = await resolveActiveT3ConnectionAndClient(deps);
  return client;
}

export function isQueueableT3Error(err: unknown): boolean {
  if (
    err instanceof T3McpError &&
    (err.code === "connection_error" || err.code === "timeout" || err.code === "aborted")
  ) {
    return true;
  }
  if (err instanceof ValidationError) {
    return err.issues.some((issue) => issue.message.endsWith(EXPIRED_T3_TOKEN_MESSAGE));
  }
  return false;
}

/** Connects to a host with the service's store, key and fetch. */
export function connectT3Host(deps: T3ServiceDeps, hostId: string | undefined, now: number): Promise<T3McpClient> {
  const { store, encryptionKey, fetchFn } = deps;
  return createActiveT3McpClient({ store, encryptionKey, hostId, fetchFn, now });
}

/** Runs a T3 call, or resolves `undefined` when the host is unreachable or its token expired. */
export async function ifT3Reachable<T>(call: () => Promise<T>): Promise<{ readonly value: T } | undefined> {
  try {
    return { value: await call() };
  } catch (err) {
    if (!isQueueableT3Error(err)) throw err;
    return undefined;
  }
}
