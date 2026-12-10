import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { AvatarUrlSchema, DisplayNameSchema, IdSchema, UsernameSchema } from "@bitig/core";
import {
  D1AccessTokenStore,
  D1AuthCodeStore,
  D1OrganisationStore,
  D1SessionStore,
  D1Storage,
  D1UserStore,
  D1WhereYouLeftOffStore,
} from "@bitig/storage-d1";
import type { AppEnv } from "../index";
import { deleteUserAccount, SoleOwnerConflictError } from "./me/account-deletion";
import {
  RequestEmailChangeSchema,
  requestEmailChange,
  VerifyEmailChangeSchema,
  verifyEmailChange,
} from "./me/email-change";
import {
  getRunNotificationEmail,
  putRunNotificationEmail,
  RunNotificationEmailSchema,
} from "./me/run-notification-email";
import { rejectInvalid } from "./request";

export { deleteUserAccount } from "./me/account-deletion";
import { generateAccessToken, generateSixDigitCode, sha256Hex } from "../auth-crypto";
import { buildAccountDeleteEmail } from "../mailer";
import { endSession } from "../session";
import { nostrPubkeyForUser, syncNostrProfile } from "../nostr-profile";

const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY_REQUESTS = 429;

const NOSTR_SYNC_RATE_WINDOW_MS = 15 * 60 * 1000;
export const NOSTR_SYNC_RATE_MAX = 10;

const UpdateProfileSchema = z
  .object({
    displayName: DisplayNameSchema.optional(),
    username: UsernameSchema.optional(),
    avatarUrl: AvatarUrlSchema.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((val) => val !== undefined), {
    message: "At least one field must be provided",
  });

const CreateTokenSchema = z.object({
  orgId: IdSchema,
  name: z.string().trim().min(1).max(120),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});

const ConfirmDeleteSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

export const meRouter = new Hono<AppEnv>()
  .get("/where-you-left-off", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const lastDismissedAt = await new D1WhereYouLeftOffStore(c.env.DB).initialize(user.id);
    return c.json({ lastDismissedAt: new Date(lastDismissedAt).toISOString() });
  })
  .post("/where-you-left-off/dismiss", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const lastDismissedAt = await new D1WhereYouLeftOffStore(c.env.DB).dismiss(user.id);
    return c.json({ lastDismissedAt: new Date(lastDismissedAt).toISOString() });
  })
  .get("/", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const orgStore = new D1OrganisationStore(c.env.DB);
    const memberships = await orgStore.listForUser(user.id);

    let openTasks = 0;
    let completedTasks = 0;
    for (const m of memberships) {
      const storage = new D1Storage({
        db: c.env.DB,
        bucket: c.env.ATTACHMENTS,
        orgId: m.organisation.id,
      });
      const tasks = await storage.getTasks();
      for (const task of tasks) {
        if (task.status === "done") {
          completedTasks += 1;
        } else if (task.status !== "archived") {
          openTasks += 1;
        }
      }
    }

    return c.json({
      user,
      memberships,
      stats: { openTasks, completedTasks },
    });
  })
  .patch(
    "/",
    zValidator("json", UpdateProfileSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const user = c.get("user");
      if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
      const patch = c.req.valid("json");
      const userStore = new D1UserStore(c.env.DB);

      if (patch.username !== undefined && patch.username !== user.username) {
        const taken = await userStore.getByUsername(patch.username);
        if (taken && taken.id !== user.id) {
          return c.json({ error: "username_taken", message: "Username is already taken" }, HTTP_CONFLICT);
        }
      }

      const updated = await userStore.update(user.id, patch);
      c.set("user", updated);
      return c.json({ user: updated });
    },
  )
  .post("/nostr/sync", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    if (nostrPubkeyForUser(user) === null) {
      return c.json(
        { error: "not_nostr_account", message: "Only accounts that sign in with Nostr can fetch a Nostr profile" },
        HTTP_BAD_REQUEST,
      );
    }

    // Each sync opens several relay sockets, so cap it per account (fails open like the other limiters).
    try {
      const stub = c.env.RATE_LIMITER.get(c.env.RATE_LIMITER.idFromName(`nostr-sync:${user.id}`));
      const hit = await stub.hit(NOSTR_SYNC_RATE_MAX, NOSTR_SYNC_RATE_WINDOW_MS);
      if (hit.limited) {
        c.header("Retry-After", String(hit.resetSeconds));
        return c.json(
          { error: "too_many_requests", message: "Rate limit exceeded. Please try again later." },
          HTTP_TOO_MANY_REQUESTS,
        );
      }
    } catch (error) {
      console.error("nostr sync rate limiter unavailable, allowing request", { error });
    }

    const result = await syncNostrProfile(
      new D1UserStore(c.env.DB),
      user,
      c.get("nostrProfileFetcher"),
      c.req.raw.signal,
    );
    c.set("user", result.user);
    return c.json({ user: result.user, found: result.found, updated: result.updated });
  })
  .post("/email", zValidator("json", RequestEmailChangeSchema, rejectInvalid), (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    return requestEmailChange(c, user, c.req.valid("json").email);
  })
  .post("/email/verify", zValidator("json", VerifyEmailChangeSchema, rejectInvalid), (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    return verifyEmailChange(c, user, c.req.valid("json"));
  })
  .get("/run-notification-email", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    return getRunNotificationEmail(c, user);
  })
  .put("/run-notification-email", zValidator("json", RunNotificationEmailSchema, rejectInvalid), async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    return putRunNotificationEmail(c, user, c.req.valid("json").enabled);
  })
  .get("/sessions", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const currentId = c.get("sessionId");
    const sessions = await new D1SessionStore(c.env.DB).listForUser(user.id);
    return c.json(
      sessions.map((s) => ({
        ...s,
        current: s.id === currentId,
      })),
    );
  })
  .delete("/sessions/:id", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const id = c.req.param("id");
    const deleted = await new D1SessionStore(c.env.DB).deleteForUser(id, user.id);
    if (!deleted) {
      return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    }
    return c.body(null, HTTP_NO_CONTENT);
  })
  .post("/sessions/revoke-others", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const revokedCount = await new D1SessionStore(c.env.DB).deleteAllForUser(user.id, c.get("sessionId"));
    return c.json({ revokedCount });
  })
  .get("/tokens", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const tokens = await new D1AccessTokenStore(c.env.DB).listForUser(user.id);
    return c.json(tokens);
  })
  .post(
    "/tokens",
    zValidator("json", CreateTokenSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const user = c.get("user");
      if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
      const input = c.req.valid("json");
      const orgStore = new D1OrganisationStore(c.env.DB);
      const membership = await orgStore.getMembership(input.orgId, user.id);
      if (!membership) {
        return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
      }
      const { token, prefix } = generateAccessToken();
      const created = await new D1AccessTokenStore(c.env.DB).create({
        userId: user.id,
        orgId: input.orgId,
        name: input.name,
        tokenHash: await sha256Hex(token),
        prefix,
        expiresAt: input.expiresAt ?? null,
      });
      return c.json({ token, credential: created }, HTTP_CREATED);
    },
  )
  .delete("/tokens/:id", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const id = c.req.param("id");
    const revoked = await new D1AccessTokenStore(c.env.DB).revoke(id, user.id);
    if (!revoked) {
      return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    }
    return c.body(null, HTTP_NO_CONTENT);
  })
  .post("/delete/code", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    const code = generateSixDigitCode();
    await new D1AuthCodeStore(c.env.DB).issue({
      email: user.email,
      codeHash: await sha256Hex(code),
      purpose: "account_delete",
      payload: { userId: user.id },
    });
    await c.get("mailer").send(buildAccountDeleteEmail(user.email, code));
    return c.json({ status: "sent" });
  })
  .post(
    "/delete/confirm",
    zValidator("json", ConfirmDeleteSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const user = c.get("user");
      if (!user) return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
      const { code } = c.req.valid("json");
      const verified = await new D1AuthCodeStore(c.env.DB).verifyAndConsume({
        email: user.email,
        codeHash: await sha256Hex(code),
        purpose: "account_delete",
      });
      if (!verified.ok || verified.record.payload?.userId !== user.id) {
        return c.json({ error: "invalid_code", message: "Invalid or expired verification code" }, HTTP_UNAUTHORIZED);
      }
      try {
        await deleteUserAccount(c.env, user.id);
      } catch (error) {
        if (error instanceof SoleOwnerConflictError) {
          return c.json({ error: "sole_owner_conflict", message: error.message, orgId: error.orgId }, HTTP_CONFLICT);
        }
        throw error;
      }
      await endSession(c);
      return c.body(null, HTTP_NO_CONTENT);
    },
  );
