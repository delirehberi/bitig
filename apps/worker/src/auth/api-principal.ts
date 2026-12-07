import type { OrganisationRole, User } from "@bitig/core";
import { D1AccessTokenStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import { ACCESS_TOKEN_PREFIX, sha256Hex } from "../auth-crypto";
import { ensureBootstrap } from "../bootstrap";
import type { AppEnv } from "../index";
import { recordAuthFailure } from "../rate-limit";
import { readSession } from "../session";

export const BEARER_PREFIX = "Bearer ";

export interface TokenScope {
  readonly orgId: string;
  readonly role: OrganisationRole;
  readonly tokenId: string;
}

interface Principal {
  readonly user: User;
  readonly token?: TokenScope | undefined;
}

/** The principal of a `Bearer btg_...` header, or `null` when the request must be refused. */
async function tokenPrincipal(c: Context<AppEnv>): Promise<Principal | null> {
  const authHeader = c.req.header("Authorization");
  if (authHeader === undefined) return null;
  const rawToken = authHeader.startsWith(BEARER_PREFIX) ? authHeader.slice(BEARER_PREFIX.length).trim() : "";
  if (!rawToken.startsWith(ACCESS_TOKEN_PREFIX)) {
    await recordAuthFailure(c);
    return null;
  }
  await ensureBootstrap(c.env.DB, c.get("config"));
  const verified = await new D1AccessTokenStore(c.env.DB).verifyByHash(await sha256Hex(rawToken));
  if (!verified) {
    await recordAuthFailure(c);
    return null;
  }
  c.set("user", verified.user);
  return {
    user: verified.user,
    token: { orgId: verified.orgId, role: verified.orgRole, tokenId: verified.token.id },
  };
}

export async function authenticate(c: Context<AppEnv>): Promise<Principal | null> {
  const session = await readSession(c);
  if (session.kind === "forged") await recordAuthFailure(c);
  return session.kind === "valid" ? { user: session.user } : tokenPrincipal(c);
}
