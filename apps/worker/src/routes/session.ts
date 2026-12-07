import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import type { User, UserOrganisationMembership } from "@bitig/core";
import { D1OrganisationStore } from "@bitig/storage-d1";
import type { Event } from "nostr-tools/pure";
import type { AppEnv } from "../index";
import { NOSTR_EMAIL_SUFFIX } from "../nostr-profile";
import { endSession } from "../session";
import { rejectInvalid } from "./request";
import { resolveCurrentUser } from "./session/current-user";
import { RegisterSchema, RequestCodeSchema, VerifyCodeSchema } from "./session/email-schemas";
import { issueLoginChallenge, SignedLoginSchema, signInWithNostr } from "./session/nostr-login";
import { registerWithEmail, requestSignInCode } from "./session/request-code";
import { verifyEmailCode } from "./session/verify-code";

export { NOSTR_REGISTER_RATE_MAX } from "./session/rate-limits";

const HTTP_UNAUTHORIZED = 401;
const HTTP_NO_CONTENT = 204;

export interface SessionResponse {
  user: string;
}

export interface AuthMeResponse {
  user: User;
  memberships: UserOrganisationMembership[];
  needsOnboarding: boolean;
}

export const sessionRouter = new Hono<AppEnv>()
  .post("/code", zValidator("json", RequestCodeSchema, rejectInvalid), (c) =>
    requestSignInCode(c, c.req.valid("json").email),
  )
  .post("/register", zValidator("json", RegisterSchema, rejectInvalid), (c) =>
    registerWithEmail(c, c.req.valid("json")),
  )
  .post("/verify", zValidator("json", VerifyCodeSchema, rejectInvalid), (c) =>
    verifyEmailCode(c, c.req.valid("json")),
  )
  .post("/challenge", issueLoginChallenge)
  .post("/nostr", zValidator("json", SignedLoginSchema, rejectInvalid), (c) =>
    signInWithNostr(c, c.req.valid("json") as Event),
  )
  .post("/logout", async (c) => {
    await endSession(c);
    return c.body(null, HTTP_NO_CONTENT);
  })
  .get("/session", async (c) => {
    const user = await resolveCurrentUser(c);
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const legacyId = user.email.endsWith(NOSTR_EMAIL_SUFFIX)
      ? user.email.slice(0, -NOSTR_EMAIL_SUFFIX.length)
      : user.username;
    return c.json<SessionResponse>({ user: legacyId });
  })
  .get("/me", async (c) => {
    const user = await resolveCurrentUser(c);
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const orgStore = new D1OrganisationStore(c.env.DB);
    const memberships = await orgStore.listForUser(user.id);
    return c.json<AuthMeResponse>({
      user,
      memberships,
      needsOnboarding: memberships.length === 0,
    });
  });
