import { DEFAULT_ORGANISATION_ID, IdSchema, hasMinimumOrgRole, type OrganisationRole, type User } from "@bitig/core";
import { D1OrganisationStore } from "@bitig/storage-d1";
import type { Context, MiddlewareHandler, Next } from "hono";
import { TEST_BOOTSTRAP_TOKEN_ID } from "../bootstrap";
import type { AppEnv } from "../index";
import { authenticate, type TokenScope } from "./api-principal";
import { configureScopedStorage } from "./scoped-storage";
import { isUserOrAdminPath, requiredWorkspaceRole } from "./workspace-rules";

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

interface Workspace {
  readonly user: User;
  readonly orgId: string;
  readonly role: OrganisationRole;
  readonly strictHumanAttribution: boolean;
}

function requestedOrganisation(c: Context<AppEnv>): string | undefined {
  const headerOrg = c.req.header("X-Bitig-Org")?.trim() ?? "";
  if (headerOrg.length > 0) return headerOrg;
  const queryOrg = c.req.query("orgId")?.trim() ?? "";
  return queryOrg.length > 0 ? queryOrg : undefined;
}

async function enterWorkspace(c: Context<AppEnv>, next: Next, workspace: Workspace) {
  const { user, orgId, role, strictHumanAttribution } = workspace;
  const minRole = requiredWorkspaceRole(c.req.method, c.req.path);
  c.set("orgId", orgId);
  c.set("orgRole", role);
  if (!isUserOrAdminPath(c.req.path) && !hasMinimumOrgRole(role, minRole)) {
    return c.json({ error: "forbidden", message: `Requires ${minRole} role` }, HTTP_FORBIDDEN);
  }
  configureScopedStorage(c, { user, orgRole: role, strictHumanAttribution }, orgId);
  return next();
}

/** A token is bound to one organisation; naming another one answers 404. */
async function enterTokenWorkspace(
  c: Context<AppEnv>,
  next: Next,
  { user, token }: { user: User; token: TokenScope },
) {
  const requested = requestedOrganisation(c);
  if (requested) {
    const org = await new D1OrganisationStore(c.env.DB).getById(token.orgId);
    if (!org || (requested !== org.id && requested !== org.slug)) {
      return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    }
  }
  const strictHumanAttribution =
    !c.get("customStorageFactory") && token.tokenId !== TEST_BOOTSTRAP_TOKEN_ID;
  return enterWorkspace(c, next, { user, orgId: token.orgId, role: token.role, strictHumanAttribution });
}

async function enterRequestedWorkspace(
  c: Context<AppEnv>,
  next: Next,
  { user, requested }: { user: User; requested: string },
) {
  const orgStore = new D1OrganisationStore(c.env.DB);
  const org = IdSchema.safeParse(requested).success
    ? await orgStore.getById(requested)
    : await orgStore.getBySlug(requested);
  const membership = org ? await orgStore.getMembership(org.id, user.id) : null;
  if (!org || !membership) {
    return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
  }
  return enterWorkspace(c, next, {
    user,
    orgId: org.id,
    role: membership.role,
    strictHumanAttribution: !c.get("customStorageFactory"),
  });
}

/** Without a named organisation: the default one if the user belongs to it, else their first. */
async function enterPreferredWorkspace(c: Context<AppEnv>, next: Next, user: User) {
  const memberships = await new D1OrganisationStore(c.env.DB).listForUser(user.id);
  const preferred =
    memberships.find((m) => m.organisation.id === DEFAULT_ORGANISATION_ID) ?? memberships[0];
  if (preferred) {
    return enterWorkspace(c, next, {
      user,
      orgId: preferred.organisation.id,
      role: preferred.role,
      strictHumanAttribution: !c.get("customStorageFactory"),
    });
  }
  if (isUserOrAdminPath(c.req.path)) {
    return next();
  }
  return c.json({ error: "not_found", message: "No organisation membership found" }, HTTP_NOT_FOUND);
}

/*
 * Guards /api/*. The dashboard authenticates with the server-side session
 * cookie set by POST /api/auth/verify; scripts and API clients authenticate
 * with a per-user personal access token (`Authorization: Bearer btg_...`).
 */
export function apiAuth(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const principal = await authenticate(c);
    if (!principal) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const { user, token } = principal;
    if (token) return enterTokenWorkspace(c, next, { user, token });
    const requested = requestedOrganisation(c);
    if (requested) return enterRequestedWorkspace(c, next, { user, requested });
    return enterPreferredWorkspace(c, next, user);
  };
}
