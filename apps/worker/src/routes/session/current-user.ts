import type { User } from "@bitig/core";
import { D1AccessTokenStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import { ACCESS_TOKEN_PREFIX, sha256Hex } from "../../auth-crypto";
import { ensureBootstrap } from "../../bootstrap";
import type { AppEnv } from "../../index";
import { recordAuthFailure } from "../../rate-limit";
import { readSession } from "../../session";

async function bearerUser(c: Context<AppEnv>): Promise<User | null> {
  const authHeader = c.req.header("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const rawToken = authHeader.slice("Bearer ".length).trim();
  if (rawToken.startsWith(ACCESS_TOKEN_PREFIX)) {
    await ensureBootstrap(c.env.DB, c.get("config"));
    const verified = await new D1AccessTokenStore(c.env.DB).verifyByHash(await sha256Hex(rawToken));
    if (verified) return verified.user;
  }
  await recordAuthFailure(c);
  return null;
}

export async function resolveCurrentUser(c: Context<AppEnv>): Promise<User | null> {
  const session = await readSession(c);
  if (session.kind === "forged") {
    await recordAuthFailure(c);
    return null;
  }
  return session.kind === "valid" ? session.user : bearerUser(c);
}
