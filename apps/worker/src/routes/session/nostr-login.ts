import { DEFAULT_ORGANISATION_ID, type User } from "@bitig/core";
import { D1OrganisationStore, D1UserStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import { verifyEvent, type Event } from "nostr-tools/pure";
import { z } from "zod";
import { runInBackground } from "../../background";
import { ensureBootstrap } from "../../bootstrap";
import type { AppEnv } from "../../index";
import { NOSTR_EMAIL_SUFFIX, nostrPlaceholderDisplayName, syncNostrProfile } from "../../nostr-profile";
import { getClientIp, recordAuthFailure } from "../../rate-limit";
import { startSession } from "../../session";
import { sessionsUnavailable, tooManyRequests } from "./common";
import { checkNostrRegisterRateLimit } from "./rate-limits";

const HTTP_UNAUTHORIZED = 401;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const LOGIN_EVENT_KIND = 22242;
const LOGIN_EVENT_CONTENT = "Sign in to Bitig";
const HEX_64 = /^[0-9a-f]{64}$/;
const NOSTR_USERNAME_PREFIX = "nostr-";
const NOSTR_USERNAME_PUBKEY_CHARS = 16;

export const SignedLoginSchema = z.object({
  id: z.string().regex(HEX_64),
  pubkey: z.string().regex(HEX_64),
  created_at: z.number().int().nonnegative(),
  kind: z.literal(LOGIN_EVENT_KIND),
  tags: z.array(z.array(z.string())),
  content: z.literal(LOGIN_EVENT_CONTENT),
  sig: z.string().regex(/^[0-9a-f]{128}$/),
});

function uniqueTagValue(tags: readonly string[][], name: string): string | undefined {
  const matches = tags.filter((tag) => tag[0] === name && tag.length === 2);
  return matches.length === 1 ? matches[0]?.[1] : undefined;
}

export async function issueLoginChallenge(c: Context<AppEnv>) {
  const unavailable = sessionsUnavailable(c);
  if (unavailable) return unavailable;
  const nonce = crypto.randomUUID();
  const origin = new URL(c.req.url).origin;
  const expiresAt = Date.now() + CHALLENGE_TTL_MS;
  const createdAt = Math.floor(Date.now() / 1000);
  const stub = c.env.LOGIN_CHALLENGE.get(c.env.LOGIN_CHALLENGE.idFromName(nonce));
  await stub.issue({ origin, expiresAt, createdAt });
  return c.json({
    nonce,
    expiresAt,
    event: {
      kind: LOGIN_EVENT_KIND,
      created_at: createdAt,
      content: LOGIN_EVENT_CONTENT,
      tags: [
        ["challenge", nonce],
        ["origin", origin],
        ["action", "login"],
      ],
    },
  });
}

async function rejectLogin(c: Context<AppEnv>) {
  await recordAuthFailure(c);
  return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
}

/** The challenge nonce when the signed event is a well-formed login for this origin. */
function challengeNonce(event: Event, requestOrigin: string): string | undefined {
  const nonce = uniqueTagValue(event.tags, "challenge");
  const matchesRequest =
    event.tags.length === 3 &&
    uniqueTagValue(event.tags, "origin") === requestOrigin &&
    uniqueTagValue(event.tags, "action") === "login";
  return matchesRequest && verifyEvent(event) ? nonce : undefined;
}

async function createNostrUser(c: Context<AppEnv>, pubkey: string, isOperator: boolean) {
  if (!isOperator) {
    const resetSeconds = await checkNostrRegisterRateLimit(c.env, getClientIp(c));
    if (resetSeconds !== null) return tooManyRequests(c, resetSeconds);
  }
  const nowIso = new Date().toISOString();
  return new D1UserStore(c.env.DB).create({
    email: `${pubkey}${NOSTR_EMAIL_SUFFIX}`,
    username: `${NOSTR_USERNAME_PREFIX}${pubkey.slice(0, NOSTR_USERNAME_PUBKEY_CHARS)}`,
    displayName: nostrPlaceholderDisplayName(pubkey),
    platformRole: isOperator ? "admin" : "user",
    status: "active",
    emailVerifiedAt: nowIso,
    lastLoginAt: nowIso,
  });
}

async function ensureOperatorMembership(db: D1Database, userId: string) {
  const orgStore = new D1OrganisationStore(db);
  if (!(await orgStore.getMembership(DEFAULT_ORGANISATION_ID, userId))) {
    await orgStore.addMember(DEFAULT_ORGANISATION_ID, userId, "owner");
  }
}

/** Best effort: fill empty profile fields from Nostr after responding; relay failures never block sign-in. */
async function syncProfileInBackground(c: Context<AppEnv>, user: User) {
  await runInBackground(
    c,
    syncNostrProfile(new D1UserStore(c.env.DB), user, c.get("nostrProfileFetcher")).then(
      (result) => {
        if (result.updated.length > 0) {
          console.info("filled profile fields from Nostr", { userId: user.id, fields: result.updated });
        }
      },
      (error: unknown) => {
        console.error("Nostr profile sync after sign-in failed", { userId: user.id, error });
      },
    ),
  );
}

export async function signInWithNostr(c: Context<AppEnv>, event: Event) {
  const unavailable = sessionsUnavailable(c);
  if (unavailable) return unavailable;

  const requestOrigin = new URL(c.req.url).origin;
  const nonce = challengeNonce(event, requestOrigin);
  if (!nonce) return rejectLogin(c);
  const stub = c.env.LOGIN_CHALLENGE.get(c.env.LOGIN_CHALLENGE.idFromName(nonce));
  if (!(await stub.consume(requestOrigin, event.created_at))) return rejectLogin(c);

  const config = c.get("config");
  await ensureBootstrap(c.env.DB, config);
  const userStore = new D1UserStore(c.env.DB);
  // Any valid key may register as an ordinary user; only allowlisted keys are operators.
  const isOperator = config.NOSTR_AUTH_PUBKEYS.includes(event.pubkey);
  const existing = await userStore.getByEmail(`${event.pubkey}${NOSTR_EMAIL_SUFFIX}`);
  if (existing && existing.status !== "active") return rejectLogin(c);
  const user = existing
    ? await userStore.update(existing.id, { lastLoginAt: new Date().toISOString() })
    : await createNostrUser(c, event.pubkey, isOperator);
  if (user instanceof Response) return user;
  // Ordinary Nostr users go through onboarding like email users instead of joining the default org.
  if (isOperator) await ensureOperatorMembership(c.env.DB, user.id);

  await startSession(c, user.id);
  await syncProfileInBackground(c, user);
  return c.json({ user: event.pubkey, isNewUser: !existing });
}
