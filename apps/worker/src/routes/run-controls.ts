import { RunControlInputSchema, hasMinimumOrgRole, type OrganisationRole, type RunControlInput } from "@bitig/core";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { ForbiddenRoleError } from "../auth";
import type { AppEnv } from "../index";
import { RunControlConflict } from "../t3/run-control-conflict";
import { controlTaskRun } from "../t3/run-controls";
import { buildServiceDeps, handleT3RouteError } from "./t3";

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;

/** Answering an approval needs the editor role. */
function assertMayControl(action: RunControlInput["action"], role: OrganisationRole | undefined): void {
  if (action !== "approve" && action !== "reject") return;
  if (role && hasMinimumOrgRole(role, "editor")) return;
  throw new ForbiddenRoleError("Forbidden: editor role required to answer an approval");
}

export const taskRunControlsRouter = new Hono<AppEnv>().post(
  "/:id/t3-run/control",
  zValidator("json", RunControlInputSchema, (result, c) => {
    if (!result.success) return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
    return undefined;
  }),
  async (c) => {
    const input = c.req.valid("json");
    assertMayControl(input.action, c.get("orgRole"));
    const actor = c.get("user")?.displayName ?? c.req.header("X-Bitig-Actor")?.trim() ?? "";
    try {
      return c.json(
        await controlTaskRun(buildServiceDeps(c), c.req.param("id"), input, {
          actor: actor.length > 0 ? actor : "API user",
          signal: c.req.raw.signal,
        }),
      );
    } catch (error) {
      if (error instanceof RunControlConflict)
        return c.json({ error: "run_control_conflict", message: error.message }, HTTP_CONFLICT);
      return handleT3RouteError(error, c);
    }
  },
);
