import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../index";
import { listTaskRunMilestones } from "../t3/run-milestones";
import { readTaskRunLogPage } from "../t3/run-log";
import { buildServiceDeps, handleT3RouteError } from "./t3";

const HTTP_BAD_REQUEST = 400;
/** Positions are T3 item indexes; 15 digits stays within the safe integer range. */
const RUN_LOG_POSITION_PATTERN = /^\d{1,15}$/u;

const RunLogQuerySchema = z.strictObject({
  after: z.string().regex(RUN_LOG_POSITION_PATTERN).optional(),
});

/** A task's run timeline milestones (#BIT-285). Read-only: the worker and agents write them. */
export const taskRunMilestonesRouter = new Hono<AppEnv>()
  .get("/:id/run-milestones", async (c) => {
    return c.json(await listTaskRunMilestones(buildServiceDeps(c), c.req.param("id")));
  })
  /**
   * One page of a task's run transcript, read from T3 on demand (#BIT-286). Nothing is saved here.
   * Pass the previous page's `nextPosition` as `after`; the request is cancelled when the client disconnects.
   */
  .get(
    "/:id/run-log",
    zValidator("query", RunLogQuerySchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const { after } = c.req.valid("query");
      try {
        const page = await readTaskRunLogPage(buildServiceDeps(c), c.req.param("id"), {
          ...(after !== undefined ? { afterPosition: Number(after) } : {}),
          signal: c.req.raw.signal,
        });
        return c.json(page);
      } catch (err) {
        return handleT3RouteError(err, c);
      }
    },
  );
