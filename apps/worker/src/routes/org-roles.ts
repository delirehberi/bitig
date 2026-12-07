import { Hono } from "hono";
import {
  DEFAULT_ROLE_ROUTING_SETTINGS,
  DEFAULT_ROLE_TRANSITION_SETTINGS,
  LABEL_MAX,
  ROLE_TEMPLATE_SEEDS,
  RoleRoutingSettingsSchema,
  RoleTransitionSettingsSchema,
  UpdateOrgRoleInputSchema,
} from "@bitig/core";
import { D1OrgRoleStore, D1RunOutcomeStore } from "@bitig/storage-d1";
import { z } from "zod";
import type { AppEnv } from "../index";
import { listOrgRoles, runOrgRoleAction, updateOrgRole } from "../org-roles";
import { resolveOwnedOrg, resolveScopedOrg } from "./org-access";

const ORG_ROLE_ACTIONS = ["merge", "ignore", "reset"] as const;
const OrgRoleActionSchema = z.enum(ORG_ROLE_ACTIONS);
const RoleMetricsQuerySchema = z.object({
  label: z.string().trim().min(1).max(LABEL_MAX).optional(),
});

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

/**
 * Bounce rate, average time and run count per role and role version (#BIT-241), optionally only
 * for tasks carrying `label`. Any member reads them, as they read the roles.
 */
orgRolesRouter.get("/:id/role-metrics", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = RoleMetricsQuerySchema.safeParse({ label: c.req.query("label") });
  if (!parsed.success) {
    return c.json({ error: "validation_error", details: parsed.error.issues }, 400);
  }
  const { org } = await resolveScopedOrg(c, c.req.param("id"), user.id);
  const stats = await new D1RunOutcomeStore(c.env.DB, org.id).statsByRoleVersion(parsed.data.label);
  return c.json({
    roles: stats.map((row) => ({ ...row, bounceRate: row.bounces / row.runs })),
  });
});

function roleScope(db: D1Database, orgId: string) {
  return { store: new D1OrgRoleStore(db, orgId), orgId, now: Date.now() };
}

orgRolesRouter.patch("/:id/roles/:slug", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = UpdateOrgRoleInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", details: parsed.error.issues }, 400);
  }
  const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
  const role = await updateOrgRole(roleScope(c.env.DB, org.id), c.req.param("slug"), parsed.data);
  return c.json({ role });
});

orgRolesRouter.post("/:id/roles/:slug/:action", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const action = OrgRoleActionSchema.safeParse(c.req.param("action"));
  if (!action.success) return c.json({ error: "not_found" }, 404);
  const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
  const role = await runOrgRoleAction(roleScope(c.env.DB, org.id), c.req.param("slug"), action.data);
  return c.json({ role });
});

/**
 * Role routing rules and confidence threshold (#BIT-236). Members read them; owners change them.
 * A rule may only name a role that exists among the seeded templates.
 */
orgRolesRouter.get("/:id/role-routing", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const { org } = await resolveScopedOrg(c, c.req.param("id"), user.id);
  const saved = await new D1OrgRoleStore(c.env.DB, org.id).getRoleRouting();
  return c.json(saved ?? DEFAULT_ROLE_ROUTING_SETTINGS);
});

orgRolesRouter.put("/:id/role-routing", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = RoleRoutingSettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", details: parsed.error.issues }, 400);
  }
  const unknownSlugs = parsed.data.rules
    .map((rule) => rule.roleSlug)
    .filter((slug) => !ROLE_TEMPLATE_SEEDS.some((seed) => seed.slug === slug));
  if (unknownSlugs.length > 0) {
    return c.json({ error: "unknown_roles", roleSlugs: [...new Set(unknownSlugs)] }, 400);
  }
  const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
  const store = new D1OrgRoleStore(c.env.DB, org.id);
  await store.saveRoleRouting(parsed.data, user.id, Date.now());
  return c.json(parsed.data);
});

/** Automatic handoffs and the hop limit (#BIT-238). Members read them; owners change them. */
orgRolesRouter.get("/:id/role-transitions", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const { org } = await resolveScopedOrg(c, c.req.param("id"), user.id);
  const saved = await new D1OrgRoleStore(c.env.DB, org.id).getRoleTransitions();
  return c.json(saved ?? DEFAULT_ROLE_TRANSITION_SETTINGS);
});

orgRolesRouter.put("/:id/role-transitions", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = RoleTransitionSettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "validation_error", details: parsed.error.issues }, 400);
  }
  const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
  await new D1OrgRoleStore(c.env.DB, org.id).saveRoleTransitions(parsed.data, user.id, Date.now());
  return c.json(parsed.data);
});
