import { Hono } from "hono";
import { UpdateOrgRoleInputSchema } from "@bitig/core";
import { D1OrgRoleStore } from "@bitig/storage-d1";
import { z } from "zod";
import type { AppEnv } from "../index";
import { listOrgRoles, runOrgRoleAction, updateOrgRole } from "../org-roles";
import { resolveOwnedOrg, resolveScopedOrg } from "./org-access";

const ORG_ROLE_ACTIONS = ["merge", "ignore", "reset"] as const;
const OrgRoleActionSchema = z.enum(ORG_ROLE_ACTIONS);

/**
 * Organisation roles built from the global templates (#BIT-229). Any member reads them; owners
 * edit, merge, ignore and reset. Mounted under `/api/orgs`.
 */
export const orgRolesRouter = new Hono<AppEnv>();

orgRolesRouter.get("/:id/roles", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const { org } = await resolveScopedOrg(c, c.req.param("id"), user.id);
  const roles = await listOrgRoles(new D1OrgRoleStore(c.env.DB, org.id), org.id, Date.now());
  return c.json({ roles });
});

orgRolesRouter.patch("/:id/roles/:slug", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = UpdateOrgRoleInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", details: parsed.error.issues }, 400);
  }
  const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
  const role = await updateOrgRole(
    new D1OrgRoleStore(c.env.DB, org.id),
    org.id,
    c.req.param("slug"),
    parsed.data,
    Date.now(),
  );
  return c.json({ role });
});

orgRolesRouter.post("/:id/roles/:slug/:action", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const action = OrgRoleActionSchema.safeParse(c.req.param("action"));
  if (!action.success) return c.json({ error: "not_found" }, 404);
  const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
  const role = await runOrgRoleAction(
    new D1OrgRoleStore(c.env.DB, org.id),
    org.id,
    c.req.param("slug"),
    action.data,
    Date.now(),
  );
  return c.json({ role });
});
