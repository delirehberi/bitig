/** Approval gate settings (#BIT-288): project defaults and per-task overrides. */
import { PutApprovalGatesInputSchema, hasMinimumOrgRole } from "@bitig/core";
import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { ForbiddenRoleError } from "../auth";
import type { AppEnv } from "../index";
import {
  getProjectApprovalGates,
  getTaskApprovalGates,
  saveProjectApprovalGates,
  saveTaskApprovalGates,
} from "../t3/approvals";
import { buildServiceDeps } from "./t3";

const HTTP_BAD_REQUEST = 400;

const validateGates = zValidator("json", PutApprovalGatesInputSchema, (result, c) => {
  if (!result.success) return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
  return undefined;
});

/** The settings tables are not organisation-scoped, so the role is checked here as well as by storage. */
function editorActor(c: Context<AppEnv>): string {
  const role = c.get("orgRole");
  if (!role || !hasMinimumOrgRole(role, "editor")) {
    throw new ForbiddenRoleError("Forbidden: editor role required to change approval gates");
  }
  return c.get("user")?.displayName ?? "API user";
}

export const projectApprovalGatesRouter = new Hono<AppEnv>()
  .get("/:id/approval-gates", async (c) => {
    return c.json({ gates: await getProjectApprovalGates(buildServiceDeps(c), c.req.param("id")) });
  })
  .put("/:id/approval-gates", validateGates, async (c) => {
    const actor = editorActor(c);
    const gates = await saveProjectApprovalGates(
      buildServiceDeps(c),
      c.req.param("id"),
      c.req.valid("json").gates,
      actor,
    );
    return c.json({ gates });
  });

export const taskApprovalGatesRouter = new Hono<AppEnv>()
  .get("/:id/approval-gates", async (c) => {
    return c.json(await getTaskApprovalGates(buildServiceDeps(c), c.req.param("id")));
  })
  .put("/:id/approval-gates", validateGates, async (c) => {
    const actor = editorActor(c);
    return c.json(
      await saveTaskApprovalGates(buildServiceDeps(c), c.req.param("id"), c.req.valid("json").gates, actor),
    );
  });
