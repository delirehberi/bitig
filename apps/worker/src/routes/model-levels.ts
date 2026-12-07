import { Hono, type Context } from "hono";
import { NotFoundError, SaveModelLevelGridInputSchema, modelLevelEntryKey, type RuntimeModel } from "@bitig/core";
import { D1ProviderFailoverStore, T3D1Store } from "@bitig/storage-d1";
import { z } from "zod";
import type { AppEnv } from "../index";
import { loadModelLevelGrid, saveModelLevelGrid, type ModelLevelGridDeps } from "../t3/model-level-grid";
import { suggestModelLevels } from "../t3/model-level-suggest";
import { createOrgRunProfileRouter, listT3ModelCapabilities } from "../t3/service";
import { resolveOwnedOrg } from "./org-access";
import { handleT3RouteError } from "./t3";

const HostIdSchema = z.string().trim().min(1).max(200);
const SuggestBodySchema = z.strictObject({ hostId: HostIdSchema.nullable() });

/**
 * The Settings grid that maps every catalog model to a run level (BIT-296), per host or for the
 * org-wide default. Owners only. Mounted under `/api/orgs`.
 */
export const modelLevelsRouter = new Hono<AppEnv>();

/** Every connected host's catalog, without repeats, for the default scope that applies to all hosts. */
async function loadAllHostsCatalog(
  deps: Parameters<typeof listT3ModelCapabilities>[0],
  cache: Cache,
): Promise<RuntimeModel[]> {
  const connections = await deps.store.listConnections();
  if (connections.length === 0) return listT3ModelCapabilities(deps, cache);
  const results = await Promise.allSettled(
    connections.map((connection) => listT3ModelCapabilities({ ...deps, hostId: connection.id }, cache)),
  );
  const loaded = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const firstFailure = results.find((result) => result.status === "rejected");
  if (loaded.length === 0 && firstFailure) throw firstFailure.reason;
  const byKey = new Map<string, RuntimeModel>();
  for (const model of loaded.flat()) {
    if (!byKey.has(modelLevelEntryKey(model))) byKey.set(modelLevelEntryKey(model), model);
  }
  return [...byKey.values()];
}

async function gridDeps(
  c: Context<AppEnv>,
  orgId: string,
  hostId: string | null,
): Promise<ModelLevelGridDeps & { store: T3D1Store }> {
  const store = new T3D1Store(c.env.DB, orgId);
  if (hostId && !(await store.getConnection(hostId))) {
    throw new NotFoundError("t3_host", hostId);
  }
  const catalogDeps = { store, encryptionKey: c.get("config").T3_ENCRYPTION_KEY, fetchFn: c.get("t3Fetch") };
  const routerSettings = await store.getAiRouterSettingsRecord();
  return {
    store,
    failover: new D1ProviderFailoverStore(c.env.DB, orgId),
    loadCatalog: (scope) =>
      scope
        ? listT3ModelCapabilities({ ...catalogDeps, hostId: scope }, caches.default)
        : loadAllHostsCatalog(catalogDeps, caches.default),
    routerEnabled: routerSettings?.enabled === true && Boolean(routerSettings.encryptedApiToken),
    now: () => Date.now(),
  };
}

async function ownedOrgId(c: Context<AppEnv>, idParam: string): Promise<string | undefined> {
  const user = c.get("user");
  if (!user) return undefined;
  const org = await resolveOwnedOrg(c, idParam, user.id);
  return org.id;
}

modelLevelsRouter.get("/:id/model-levels", async (c) => {
  const orgId = await ownedOrgId(c, c.req.param("id"));
  if (!orgId) return c.json({ error: "unauthorized" }, 401);
  const rawHostId = c.req.query("hostId")?.trim();
  const parsedHostId = rawHostId ? HostIdSchema.safeParse(rawHostId) : undefined;
  if (parsedHostId && !parsedHostId.success) {
    return c.json({ error: "validation_error", details: parsedHostId.error.issues }, 400);
  }
  const hostId = parsedHostId?.data ?? null;
  const deps = await gridDeps(c, orgId, hostId);
  return c.json(await loadModelLevelGrid(deps, hostId));
});

modelLevelsRouter.put("/:id/model-levels", async (c) => {
  const orgId = await ownedOrgId(c, c.req.param("id"));
  if (!orgId) return c.json({ error: "unauthorized" }, 401);
  const parsed = SaveModelLevelGridInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", details: parsed.error.issues }, 400);
  }
  const deps = await gridDeps(c, orgId, parsed.data.hostId);
  return c.json(await saveModelLevelGrid(deps, parsed.data));
});

modelLevelsRouter.post("/:id/model-levels/suggest", async (c) => {
  const orgId = await ownedOrgId(c, c.req.param("id"));
  if (!orgId) return c.json({ error: "unauthorized" }, 401);
  const parsed = SuggestBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", details: parsed.error.issues }, 400);
  }
  const deps = await gridDeps(c, orgId, parsed.data.hostId);
  const router = await createOrgRunProfileRouter({
    store: deps.store,
    encryptionKey: c.get("config").T3_ENCRYPTION_KEY,
    fetchFn: c.get("t3Fetch"),
  });
  try {
    return c.json(await suggestModelLevels({ ...deps, router, signal: c.req.raw.signal }, parsed.data.hostId));
  } catch (err) {
    return handleT3RouteError(err, c);
  }
});
