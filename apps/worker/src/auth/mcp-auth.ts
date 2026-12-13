import { BOOTSTRAP_ADMIN_USER_ID } from "@bitig/core";
import { D1AccessTokenStore, D1UserStore } from "@bitig/storage-d1";
import type { Context, MiddlewareHandler, Next } from "hono";
import { ACCESS_TOKEN_PREFIX, sha256Hex } from "../auth-crypto";
import { ensureBootstrap } from "../bootstrap";
import type { AppEnv } from "../index";
import { authenticateMcpRun } from "../mcp-run-auth";
import { MCP_RUN_TOKEN_PREFIX } from "../mcp-run-token";
import { MANAGED_MCP_TOKEN_PATTERN } from "../mcp-token-crypto";
import { recordAuthFailure } from "../rate-limit";
import { BEARER_PREFIX } from "./api-principal";
import { lookUpOrganisation } from "./mcp-token-lookup";
import { configureScopedStorage } from "./scoped-storage";

const MCP_REALM_HEADER_VALUE = 'Bearer realm="bitig-mcp"';
const URL_TOKEN_PARAM = "token";
const HTTP_UNAUTHORIZED = 401;
const HTTP_UNAVAILABLE = 503;

function unauthorized(c: Context<AppEnv>) {
  return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED, {
    "WWW-Authenticate": MCP_REALM_HEADER_VALUE,
  });
}

async function rejectCredentials(c: Context<AppEnv>) {
  await recordAuthFailure(c);
  return unauthorized(c);
}

function unavailable(c: Context<AppEnv>) {
  return c.json(
    { error: "unavailable", message: "MCP token verification is temporarily unavailable." },
    HTTP_UNAVAILABLE,
  );
}

async function enterAsOwner(c: Context<AppEnv>, next: Next, orgId: string) {
  c.set("orgId", orgId);
  c.set("orgRole", "owner");
  configureScopedStorage(c, { orgRole: "owner", isMcp: true }, orgId);
  return next();
}

async function authenticateUrlToken(c: Context<AppEnv>, next: Next) {
  const token = c.req.query(URL_TOKEN_PARAM);
  if (token === undefined) return unauthorized(c);
  const found = await lookUpOrganisation(c.env.DB, {
    token,
    legacyToken: c.get("config").MCP_URL_TOKEN,
    transport: "query",
  });
  if (found === "unavailable") return unavailable(c);
  if (!found.orgId) return rejectCredentials(c);
  if (found.label !== undefined) c.set("mcpTokenLabel", found.label);
  return enterAsOwner(c, next, found.orgId);
}

async function authenticateAccessToken(c: Context<AppEnv>, next: Next, token: string) {
  await ensureBootstrap(c.env.DB, c.get("config"));
  const verified = await new D1AccessTokenStore(c.env.DB).verifyByHash(await sha256Hex(token));
  if (!verified) return rejectCredentials(c);
  c.set("user", verified.user);
  c.set("orgId", verified.orgId);
  c.set("orgRole", verified.orgRole);
  configureScopedStorage(c, { user: verified.user, orgRole: verified.orgRole, isMcp: true }, verified.orgId);
  return next();
}

/** A token minted for one agent run (#BIT-232): editor access, and only while that run is active. */
async function authenticateRunToken(c: Context<AppEnv>, next: Next, token: string) {
  const orgId = await authenticateMcpRun(c, token);
  if (!orgId) return unauthorized(c);
  configureScopedStorage(c, { orgRole: "editor", isMcp: true }, orgId);
  return next();
}

async function attachBootstrapUser(c: Context<AppEnv>): Promise<void> {
  try {
    await ensureBootstrap(c.env.DB, c.get("config"));
    const bootstrapUser = await new D1UserStore(c.env.DB).getById(BOOTSTRAP_ADMIN_USER_ID);
    if (bootstrapUser) c.set("user", bootstrapUser);
  } catch {
    // Tables may not be initialized in unit tests that mock only mcp_tokens.
  }
}

async function authenticateServiceToken(c: Context<AppEnv>, next: Next, token: string) {
  const legacyToken = c.get("config").MCP_AUTH_TOKEN;
  if (!legacyToken && !MANAGED_MCP_TOKEN_PATTERN.test(token)) {
    return unauthorized(c);
  }
  const found = await lookUpOrganisation(c.env.DB, { token, legacyToken, transport: "bearer" });
  if (found === "unavailable") return unavailable(c);
  if (!found.orgId) return rejectCredentials(c);
  if (found.label !== undefined) c.set("mcpTokenLabel", found.label);
  await attachBootstrapUser(c);
  return enterAsOwner(c, next, found.orgId);
}

/*
 * Guards /mcp. Clients authenticate with a per-user personal access token
 * (`Authorization: Bearer btg_...`), which scopes `/mcp` to that token's
 * organisation and user role. Also supports managed MCP tokens (`bitig_mcp_...`)
 * and legacy `MCP_AUTH_TOKEN` / `MCP_URL_TOKEN` bindings (associated with the
 * bootstrap admin in the default organisation).
 */
export function bearerAuth(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const authHeader = c.req.header("Authorization");
    if (authHeader === undefined) return authenticateUrlToken(c, next);

    const token = authHeader.startsWith(BEARER_PREFIX) ? authHeader.slice(BEARER_PREFIX.length).trim() : "";
    if (!token) return rejectCredentials(c);
    if (token.startsWith(MCP_RUN_TOKEN_PREFIX)) return authenticateRunToken(c, next, token);

    return token.startsWith(ACCESS_TOKEN_PREFIX)
      ? authenticateAccessToken(c, next, token)
      : authenticateServiceToken(c, next, token);
  };
}
