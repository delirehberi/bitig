import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { hasMinimumOrgRole, resolveTaskRef } from "@bitig/core";
import type { AppEnv } from "../app-env";
import { ForbiddenRoleError } from "../auth";
import { confirmTaskHandoff, HandoffConflict } from "../task-handoffs";
import { buildServiceDeps, handleT3RouteError } from "./t3";

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const ConfirmationSchema = z.strictObject({ handoffId: z.string().min(1), nextRole: z.string().min(1) });

export const taskHandoffsRouter = new Hono<AppEnv>()
  .get("/:id/handoffs", async (context) => {
    const deps = buildServiceDeps(context);
    const taskId = await resolveTaskRef(deps.storage, context.req.param("id"), { signal: context.req.raw.signal });
    return context.json({ handoffs: await deps.store.handoffs.list(taskId) });
  })
  .post(
    "/:id/handoffs/confirm",
    zValidator("json", ConfirmationSchema, (result, context) => {
      if (!result.success)
        return context.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      return undefined;
    }),
    async (context) => {
      const user = context.get("user");
      const role = context.get("orgRole");
      if (
        !user ||
        context.get("agentRun") ||
        context.req.header("X-Bitig-Agent") ||
        !role ||
        !hasMinimumOrgRole(role, "editor")
      ) {
        throw new ForbiddenRoleError("A signed-in human editor must confirm the next role");
      }
      try {
        const handoff = await confirmTaskHandoff(
          buildServiceDeps(context),
          {
            taskId: context.req.param("id"),
            ...context.req.valid("json"),
          },
          { actor: user.id, signal: context.req.raw.signal },
        );
        return context.json({ handoff });
      } catch (error) {
        if (error instanceof HandoffConflict)
          return context.json({ error: "handoff_conflict", message: error.message }, HTTP_CONFLICT);
        return handleT3RouteError(error, context);
      }
    },
  );
