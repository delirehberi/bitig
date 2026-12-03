import { Hono } from "hono";
import type { AppEnv } from "../index";
import { listTaskRunMilestones } from "../t3/run-milestones";
import { buildServiceDeps } from "./t3";

/** A task's run timeline milestones (#BIT-285). Read-only: the worker and agents write them. */
export const taskRunMilestonesRouter = new Hono<AppEnv>().get("/:id/run-milestones", async (c) => {
  return c.json(await listTaskRunMilestones(buildServiceDeps(c), c.req.param("id")));
});
