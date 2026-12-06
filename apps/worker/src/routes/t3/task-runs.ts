import { Hono } from "hono";
import type { AppEnv } from "../../index";
import {
  ContinueT3RunInputSchema,
  NotFoundError,
  ReplyToT3RunInputSchema,
  RespondT3PendingRequestInputSchema,
  StartT3ThreadInputSchema,
} from "@bitig/core";
import { stopTaskRunWithMilestone } from "../../t3/run-controls";
import {
  continueTaskT3RunOnModel,
  getTaskT3RunLiveStatus,
  launchTaskInT3,
  replyToTaskT3Run,
  respondToTaskT3Request,
  resumeTaskT3RunNow,
} from "../../t3/service";
import { buildServiceDeps, handleT3RouteError, HTTP_CREATED, jsonBody, readActor } from "./shared";

export const taskRunsRouter = new Hono<AppEnv>()
  .get("/:id/t3-run", async (c) => {
    const id = c.req.param("id");
    const task = await c.get("storage").getTask(id);
    if (!task) {
      throw new NotFoundError("task", id);
    }
    try {
      const status = await getTaskT3RunLiveStatus(buildServiceDeps(c), id);
      return c.json(status);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/:id/t3-run/dispatch", async (c) => {
    const id = c.req.param("id");
    const task = await c.get("storage").getTask(id);
    if (!task) {
      throw new NotFoundError("task", id);
    }
    try {
      const status = await getTaskT3RunLiveStatus(buildServiceDeps(c), id);
      return c.json(status);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post(
    "/:id/t3-run",
    jsonBody(StartT3ThreadInputSchema),
    async (c) => {
      const id = c.req.param("id");
      const input = c.req.valid("json");
      const actor = readActor(c);
      try {
        const result = await launchTaskInT3(buildServiceDeps(c), {
          taskRef: id,
          workspaceStrategy: input.workspaceStrategy,
          providerInstanceId:
            input.providerInstanceId ?? input.modelSelection?.providerInstanceId,
          model: input.model ?? input.modelSelection?.model,
          options:
            input.options ?? input.modelOptions ?? input.modelSelection?.options,
          level: input.level,
          runtimeMode: input.runtimeMode,
          actor,
        });
        return c.json(result, HTTP_CREATED);
      } catch (err) {
        return handleT3RouteError(err, c);
      }
    },
  )
  .post(
    "/:id/t3-run/reply",
    jsonBody(ReplyToT3RunInputSchema),
    async (c) => {
      const id = c.req.param("id");
      const input = c.req.valid("json");
      const actor = readActor(c);
      try {
        const result = await replyToTaskT3Run(buildServiceDeps(c), id, {
          body: input.body,
          author: input.author,
          modelSelection: input.modelSelection,
          freshSession: input.freshSession,
          actor,
        });
        return c.json(result, HTTP_CREATED);
      } catch (err) {
        return handleT3RouteError(err, c);
      }
    },
  )
  .post("/:id/t3-run/stop", async (c) => {
    const id = c.req.param("id");
    try {
      const result = await stopTaskRunWithMilestone(buildServiceDeps(c), id, {
        actor: c.get("user")?.displayName ?? c.req.header("X-Bitig-Actor")?.trim() ?? "API user",
        signal: c.req.raw.signal,
      });
      return c.json(result);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/:id/t3-run/resume", async (c) => {
    const id = c.req.param("id");
    try {
      const result = await resumeTaskT3RunNow(buildServiceDeps(c), id);
      return c.json(result);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post(
    "/:id/t3-run/continue",
    jsonBody(ContinueT3RunInputSchema),
    async (c) => {
      const id = c.req.param("id");
      const input = c.req.valid("json");
      try {
        const result = await continueTaskT3RunOnModel(buildServiceDeps(c), id, input.selection);
        return c.json(result);
      } catch (err) {
        return handleT3RouteError(err, c);
      }
    },
  )
  .post(
    "/:id/t3-run/respond",
    jsonBody(RespondT3PendingRequestInputSchema),
    async (c) => {
      const id = c.req.param("id");
      const body = c.req.valid("json");
      const actor = readActor(c);
      try {
        const result = await respondToTaskT3Request(buildServiceDeps(c), id, { ...body, actor });
        return c.json(result);
      } catch (err) {
        return handleT3RouteError(err, c);
      }
    },
  );
