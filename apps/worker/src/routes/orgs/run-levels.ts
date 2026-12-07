import { T3D1Store } from "@bitig/storage-d1";
import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { validateAndSaveOrgRunLevels } from "../../t3/service";
import { resolveOwnedOrg, resolveScopedOrg } from "../org-access";
import { handleT3RouteError } from "../t3";
import { parseBody, withUser } from "./handler";
import { putRunLevelsBodySchema, toRunLevelsUpdate } from "./run-level-schemas";

export const runLevelsRouter = new Hono<AppEnv>();

runLevelsRouter.get(
  "/:id/run-levels",
  withUser<"/:id/run-levels">(async (c, user) => {
    const { org } = await resolveScopedOrg(c, c.req.param("id"), user.id);
    const rawHostIdQuery = c.req.query("hostId")?.trim();
    const hostIdQuery = rawHostIdQuery && rawHostIdQuery.length > 0 ? rawHostIdQuery : undefined;
    const store = new T3D1Store(c.env.DB, org.id);
    const [levels, models] = await Promise.all([
      store.listRunLevels(hostIdQuery ? { hostId: hostIdQuery } : undefined),
      store.listRunLevelModels(),
    ]);
    return c.json({ levels, models });
  }),
);

runLevelsRouter.put(
  "/:id/run-levels",
  withUser<"/:id/run-levels">(async (c, user) => {
    const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
    const parsed = await parseBody(c, putRunLevelsBodySchema);
    if ("response" in parsed) return parsed.response;

    const store = new T3D1Store(c.env.DB, org.id);
    try {
      const result = await validateAndSaveOrgRunLevels(
        {
          store,
          encryptionKey: c.get("config").T3_ENCRYPTION_KEY,
          fetchFn: c.get("t3Fetch"),
        },
        toRunLevelsUpdate(parsed.data),
        caches.default,
      );
      return c.json(result);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  }),
);
