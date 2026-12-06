import type { T3ModelCapability } from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";
import { resolveActiveT3ConnectionAndClient } from "./connection";
import type { T3ServiceDeps } from "./deps";

/** How long the model list from `orchestrator_capabilities` is reused before T3 is asked again. */
export const T3_CAPABILITIES_CACHE_TTL_SECONDS = 5 * 60;

/** Synthetic origin for Cache API keys; it is never fetched. */
const T3_CAPABILITIES_CACHE_ORIGIN = "https://t3-capabilities.bitig.internal";

async function capabilitiesCacheKey(connection: {
  orgId: string;
  id: string;
  mcpUrl: string;
  connectedAt: number;
  updatedAt: number;
}): Promise<Request> {
  // Hash so the cache key carries no T3 host details; scoped to orgId + hostId + token update time.
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      `${connection.orgId}\n${connection.id}\n${connection.mcpUrl}\n${String(connection.connectedAt)}\n${String(connection.updatedAt)}`,
    ),
  );
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return new Request(`${T3_CAPABILITIES_CACHE_ORIGIN}/${hex}`);
}

/**
 * Lists the models a connected T3 host offers (`orchestrator_capabilities`), reusing the list for
 * `T3_CAPABILITIES_CACHE_TTL_SECONDS` through the Workers Cache API when a cache is given. Scoped by
 * `orgId`, `hostId`, and connection timestamp so two hosts or two organisations never share a cache
 * entry. A cache failure only costs a fresh call to T3; it never fails the request.
 */
export async function listT3ModelCapabilities(
  deps: Pick<T3ServiceDeps, "store" | "encryptionKey" | "fetchFn"> & { hostId?: string | undefined },
  cache: Cache | undefined,
): Promise<T3ModelCapability[]> {
  const { connection, client: mcpClient } = await resolveActiveT3ConnectionAndClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: deps.hostId,
    fetchFn: deps.fetchFn,
  });
  const cacheKey = cache ? await capabilitiesCacheKey(connection) : undefined;

  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey).catch((err: unknown) => {
      console.warn("reading cached T3 capabilities failed", err);
      return undefined;
    });
    if (cached) {
      const body: unknown = await cached.json();
      if (Array.isArray(body)) {
        return body as T3ModelCapability[];
      }
    }
  }

  const capabilities = await mcpClient.listModelCapabilities();

  if (cache && cacheKey) {
    const response = Response.json(capabilities, {
      headers: { "Cache-Control": `max-age=${String(T3_CAPABILITIES_CACHE_TTL_SECONDS)}` },
    });
    await cache.put(cacheKey, response).catch((err: unknown) => {
      console.warn("caching T3 capabilities failed", err);
    });
  }
  return capabilities;
}

export async function readCachedCapabilitiesForOrg(
  store: T3D1Store,
  cache?: Cache,
): Promise<T3ModelCapability[]> {
  if (!cache) return [];
  try {
    const connections = await store.listConnections();
    const collected: T3ModelCapability[] = [];
    for (const connection of connections) {
      const key = await capabilitiesCacheKey(connection);
      const cached = await cache.match(key).catch(() => undefined);
      if (cached) {
        const body: unknown = await cached.json().catch(() => undefined);
        if (Array.isArray(body)) {
          collected.push(...(body as T3ModelCapability[]));
        }
      }
    }
    return collected;
  } catch {
    return [];
  }
}
