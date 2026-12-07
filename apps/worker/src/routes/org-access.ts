import type { Context } from "hono";
import { IdSchema, NotFoundError, hasMinimumOrgRole } from "@bitig/core";
import { D1OrganisationStore } from "@bitig/storage-d1";
import type { AppEnv } from "../index";
import { ForbiddenRoleError } from "../auth";

/** The organisation by ID or slug, and the user's membership. Non-members get 404 so existence is not leaked. */
export async function resolveOrgForMember(db: D1Database, idOrSlug: string, userId: string) {
  const orgStore = new D1OrganisationStore(db);
  const org = IdSchema.safeParse(idOrSlug).success
    ? await orgStore.getById(idOrSlug)
    : await orgStore.getBySlug(idOrSlug);
  if (!org) {
    throw new NotFoundError("organisation", idOrSlug);
  }
  const membership = await orgStore.getMembership(org.id, userId);
  if (!membership) {
    // Non-members get 404 so organisation existence is not leaked
    throw new NotFoundError("organisation", idOrSlug);
  }
  return { orgStore, org, membership };
}

function isBearerOrHeaderScoped(c: Context<AppEnv>): boolean {
  return (
    Boolean(c.req.header("Authorization")?.startsWith("Bearer ")) ||
    Boolean(c.req.header("X-Bitig-Org")?.trim())
  );
}

/**
 * The organisation named in the path for one of its members. A token or `X-Bitig-Org` scoped to another
 * organisation gets 404; `scopedOrgId` is set when the request is scoped to this one.
 */
export async function resolveScopedOrg(c: Context<AppEnv>, idParam: string, userId: string) {
  const { org, membership } = await resolveOrgForMember(c.env.DB, idParam, userId);
  const scopedOrgId = isBearerOrHeaderScoped(c) ? c.get("orgId") : undefined;
  if (scopedOrgId && scopedOrgId !== org.id) {
    throw new NotFoundError("organisation", idParam);
  }
  return { org, membership, scopedOrgId };
}

/**
 * The organisation named in the path when the signed-in user owns it. A token or `X-Bitig-Org` scoped
 * to another organisation gets 404, and the token's own role applies when it is scoped to this one.
 */
export async function resolveOwnedOrg(c: Context<AppEnv>, idParam: string, userId: string) {
  const { org, membership, scopedOrgId } = await resolveScopedOrg(c, idParam, userId);
  const effectiveRole = (scopedOrgId ? c.get("orgRole") : undefined) ?? membership.role;
  if (!hasMinimumOrgRole(effectiveRole, "owner")) {
    throw new ForbiddenRoleError("owner role required");
  }
  return org;
}

/** Like `resolveOrgForMember`, refusing members whose membership role is below owner. */
export async function resolveOrgForOwner(db: D1Database, idOrSlug: string, userId: string) {
  const resolved = await resolveOrgForMember(db, idOrSlug, userId);
  if (!hasMinimumOrgRole(resolved.membership.role, "owner")) {
    throw new ForbiddenRoleError("owner role required");
  }
  return resolved;
}
