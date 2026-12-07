import { normalizeEmail, type User } from "@bitig/core";
import {
  D1AuthCodeStore,
  D1InvitationStore,
  D1OrganisationStore,
  D1UserStore,
} from "@bitig/storage-d1";
import type { Context } from "hono";
import type { z } from "zod";
import { sha256Hex } from "../../auth-crypto";
import { ensureBootstrap } from "../../bootstrap";
import type { AppEnv } from "../../index";
import { recordAuthFailure } from "../../rate-limit";
import { startSession } from "../../session";
import { sessionsUnavailable } from "./common";
import type { VerifyCodeSchema } from "./email-schemas";

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_CONFLICT = 409;

type Verification = Extract<Awaited<ReturnType<D1AuthCodeStore["verifyAndConsume"]>>, { ok: true }>;

interface SignedIn {
  readonly user: User;
  readonly isNewUser: boolean;
}

async function createVerifiedUser(
  c: Context<AppEnv>,
  email: string,
  record: Verification["record"],
): Promise<SignedIn | Response> {
  const payload = record.payload;
  if (record.purpose !== "register" || !payload?.username || !payload.displayName) {
    await recordAuthFailure(c);
    return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
  }
  const userStore = new D1UserStore(c.env.DB);
  if (await userStore.getByUsername(payload.username)) {
    return c.json({ error: "username_taken", message: "Username is already taken" }, HTTP_CONFLICT);
  }
  const nowIso = new Date().toISOString();
  const user = await userStore.create({
    email,
    username: payload.username,
    displayName: payload.displayName,
    platformRole: email === c.get("config").BOOTSTRAP_ADMIN_EMAIL ? "admin" : "user",
    status: "active",
    emailVerifiedAt: nowIso,
    lastLoginAt: nowIso,
  });
  return { user, isNewUser: true };
}

async function signInUser(
  c: Context<AppEnv>,
  email: string,
  record: Verification["record"],
): Promise<SignedIn | Response> {
  const userStore = new D1UserStore(c.env.DB);
  const existing = await userStore.getByEmail(email);
  if (!existing) return createVerifiedUser(c, email, record);
  if (existing.status !== "active") {
    await recordAuthFailure(c);
    return c.json({ error: "account_disabled", message: "Account is disabled" }, HTTP_FORBIDDEN);
  }
  const nowIso = new Date().toISOString();
  const user = await userStore.update(existing.id, {
    emailVerifiedAt: existing.emailVerifiedAt ?? nowIso,
    lastLoginAt: nowIso,
  });
  return { user, isNewUser: false };
}

async function acceptInvitation(db: D1Database, inviteToken: string, user: User, email: string) {
  const invStore = new D1InvitationStore(db);
  const inv = await invStore.getByTokenHash(await sha256Hex(inviteToken));
  if (!inv || normalizeEmail(inv.email) !== email) return;
  await invStore.accept(inv.id);
  const orgStore = new D1OrganisationStore(db);
  if (!(await orgStore.getMembership(inv.orgId, user.id))) {
    await orgStore.addMember(inv.orgId, user.id, inv.role);
  }
}

async function createFirstOrganisation(db: D1Database, name: string, userId: string) {
  const orgStore = new D1OrganisationStore(db);
  const existingOrgs = await orgStore.listForUser(userId);
  if (existingOrgs.length === 0) {
    await orgStore.create({ name }, userId);
  }
}

export async function verifyEmailCode(c: Context<AppEnv>, body: z.output<typeof VerifyCodeSchema>) {
  const unavailable = sessionsUnavailable(c);
  if (unavailable) return unavailable;

  const email = normalizeEmail(body.email);
  await ensureBootstrap(c.env.DB, c.get("config"));
  const verified = await new D1AuthCodeStore(c.env.DB).verifyAndConsume({
    email,
    codeHash: await sha256Hex(body.code),
    purpose: ["sign_in", "register"],
  });

  if (!verified.ok) {
    await recordAuthFailure(c);
    return c.json(
      { error: "invalid_code", message: "Invalid or expired verification code", reason: verified.reason },
      HTTP_UNAUTHORIZED,
    );
  }

  const signedIn = await signInUser(c, email, verified.record);
  if (signedIn instanceof Response) return signedIn;
  const { user, isNewUser } = signedIn;

  const inviteToken = body.inviteToken ?? verified.record.payload?.inviteToken;
  if (inviteToken) {
    await acceptInvitation(c.env.DB, inviteToken, user, email);
  } else if (body.organisationName) {
    await createFirstOrganisation(c.env.DB, body.organisationName, user.id);
  }

  await startSession(c, user.id);
  const memberships = await new D1OrganisationStore(c.env.DB).listForUser(user.id);
  return c.json({
    user: user.username,
    profile: user,
    memberships,
    needsOnboarding: memberships.length === 0,
    isNewUser,
  });
}
