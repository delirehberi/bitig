import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { NotFoundError, ValidationError } from "@bitig/core";
import {
  resolveTaskRunProfileWithSelection,
  suggestTaskRunProfile,
  type T3ServiceDeps,
} from "../../t3/service";
import { PutTaskRunProfileBodySchema } from "./body-schemas";
import { buildServiceDeps, handleT3RouteError, jsonBody, readHostIdQuery } from "./shared";

async function assertRunLevelExists({ store }: T3ServiceDeps, levelKey: string): Promise<void> {
  const levels = await store.listRunLevels();
  if (levels.some((level) => level.key === levelKey)) return;
  throw new ValidationError("taskRunProfile", [
    {
      code: "custom",
      path: ["level"],
      message: `Run level "${levelKey}" does not exist in this organisation.`,
      input: levelKey,
    },
  ]);
}

export const taskRunProfileRouter = new Hono<AppEnv>()
  .get("/:id/run-profile", async (c) => {
    const id = c.req.param("id");
    try {
      const result = await resolveTaskRunProfileWithSelection(buildServiceDeps(c), id, {
        hostId: readHostIdQuery(c.req.query("hostId")),
      });
      return c.json({
        profile: result.profile ?? null,
        resolved: result.resolved,
        ...(result.nextLevelUp ? { nextLevelUp: result.nextLevelUp } : {}),
        routerEnabled: result.routerEnabled,
      });
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .put(
    "/:id/run-profile",
    jsonBody(PutTaskRunProfileBodySchema),
    async (c) => {
      const id = c.req.param("id");
      const task = await c.get("storage").getTask(id);
      if (!task) {
        throw new NotFoundError("task", id);
      }
      const body = c.req.valid("json");
      const deps = buildServiceDeps(c);
      if (body.level) await assertRunLevelExists(deps, body.level);
      const saved = await deps.store.saveTaskRunProfile({
        taskId: task.id,
        ...body,
        source: "manual",
        updatedBy: c.get("user")?.id ?? c.req.header("X-Bitig-Actor") ?? "you",
      });
      await deps.publishRealtime?.({ type: "task_run_profile.updated", taskId: task.id });
      const { resolved, nextLevelUp, routerEnabled } = await resolveTaskRunProfileWithSelection(deps, task.id, {
        hostId: readHostIdQuery(c.req.query("hostId")),
      });
      return c.json({
        profile: saved,
        resolved,
        ...(nextLevelUp ? { nextLevelUp } : {}),
        routerEnabled,
      });
    },
  )
  .delete("/:id/run-profile", async (c) => {
    const id = c.req.param("id");
    const task = await c.get("storage").getTask(id);
    if (!task) {
      throw new NotFoundError("task", id);
    }
    const deps = buildServiceDeps(c);
    await deps.store.deleteTaskRunProfile(task.id);
    await deps.publishRealtime?.({ type: "task_run_profile.updated", taskId: task.id });
    const { resolved, nextLevelUp, routerEnabled } = await resolveTaskRunProfileWithSelection(deps, task.id, {
      hostId: readHostIdQuery(c.req.query("hostId")),
    });
    return c.json({
      profile: null,
      resolved,
      ...(nextLevelUp ? { nextLevelUp } : {}),
      routerEnabled,
    });
  })
  .post("/:id/run-profile/suggest", async (c) => {
    const id = c.req.param("id");
    const actor = c.get("user")?.id ?? c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent") ?? "router";
    try {
      const result = await suggestTaskRunProfile(buildServiceDeps(c), id, {
        actor,
        hostId: readHostIdQuery(c.req.query("hostId")),
        cache: caches.default,
        signal: c.req.raw.signal,
      });
      return c.json({
        profile: result.profile,
        resolved: result.resolved,
        suggestion: result.suggestion,
        suggestionFailure: result.suggestionFailure,
        stored: result.stored,
        routerEnabled: result.routerEnabled,
        ...(result.nextLevelUp ? { nextLevelUp: result.nextLevelUp } : {}),
      });
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  });
