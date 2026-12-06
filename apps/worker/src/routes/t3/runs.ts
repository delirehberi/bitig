import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { NotFoundError } from "@bitig/core";
import { listAndWatchT3Runs } from "../../t3/activity-runs";
import { PutProjectRunSettingsBodySchema } from "./body-schemas";
import { buildServiceDeps, jsonBody, t3Store } from "./shared";

export const runsRouter = new Hono<AppEnv>()
  // Every task run profile in the organisation plus its run levels, so task cards can show a level chip
  // without one request per task (#BIT-188).
  .get("/run-profiles", async (c) => {
    const store = t3Store(c);
    const [profiles, levels] = await Promise.all([store.listTaskRunProfiles(), store.listRunLevels()]);
    return c.json({ profiles, levels });
  })
  .get("/runs", async (c) => {
    const result = await listAndWatchT3Runs(buildServiceDeps(c), c.env, c.get("orgId"));
    return c.json(result);
  })
  .get("/projects/:projectId/run-settings", async (c) => {
    const projectId = c.req.param("projectId");
    const project = await c.get("storage").getProject(projectId);
    if (!project) {
      throw new NotFoundError("project", projectId);
    }
    const store = t3Store(c);
    const settings = await store.getProjectRunSettings(project.id);
    if (!settings) {
      throw new NotFoundError("project", projectId);
    }
    return c.json(settings);
  })
  .put(
    "/projects/:projectId/run-settings",
    jsonBody(PutProjectRunSettingsBodySchema),
    async (c) => {
      const projectId = c.req.param("projectId");
      const project = await c.get("storage").getProject(projectId);
      if (!project) {
        throw new NotFoundError("project", projectId);
      }
      const body = c.req.valid("json");
      const store = t3Store(c);
      const settings = await store.upsertProjectRunSettings(project.id, {
        ...(body.defaultRunLevel !== undefined
          ? { defaultRunLevel: body.defaultRunLevel }
          : body.defaultLevel !== undefined
            ? { defaultRunLevel: body.defaultLevel }
            : {}),
        ...(body.serialPaths !== undefined ? { serialPaths: body.serialPaths } : {}),
        ...(body.maxParallelChildren !== undefined
          ? { maxParallelChildren: body.maxParallelChildren }
          : {}),
      });
      return c.json(settings);
    },
  );
