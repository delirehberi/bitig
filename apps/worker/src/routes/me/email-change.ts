import { EmailSchema, normalizeEmail, type User } from "@bitig/core";
import { D1AuthCodeStore, D1SessionStore, D1UserStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import { z } from "zod";
import { generateSixDigitCode, sha256Hex } from "../../auth-crypto";
import type { AppEnv } from "../../index";
import { buildEmailChangeEmail } from "../../mailer";

const HTTP_UNAUTHORIZED = 401;
const HTTP_CONFLICT = 409;

export const RequestEmailChangeSchema = z.object({
  email: EmailSchema,
});

export const VerifyEmailChangeSchema = z.object({
  email: EmailSchema,
  code: z.string().trim().regex(/^\d{6}$/),
});

export async function requestEmailChange(c: Context<AppEnv>, user: User, rawEmail: string) {
  const newEmail = normalizeEmail(rawEmail);
  const userStore = new D1UserStore(c.env.DB);
  const existing = await userStore.getByEmail(newEmail);
  if (existing && existing.id !== user.id) {
    return c.json({ error: "email_taken", message: "Email is already in use" }, HTTP_CONFLICT);
  }

  const code = generateSixDigitCode();
  const codeStore = new D1AuthCodeStore(c.env.DB);
  await codeStore.issue({
    email: newEmail,
    codeHash: await sha256Hex(code),
    purpose: "email_change",
    payload: { userId: user.id },
  });
  await c.get("mailer").send(buildEmailChangeEmail(newEmail, code));
  return c.json({ status: "sent" });
}

export async function verifyEmailChange(
  c: Context<AppEnv>,
  user: User,
  body: z.output<typeof VerifyEmailChangeSchema>,
) {
  const newEmail = normalizeEmail(body.email);

  const codeStore = new D1AuthCodeStore(c.env.DB);
  const verified = await codeStore.verifyAndConsume({
    email: newEmail,
    codeHash: await sha256Hex(body.code),
    purpose: "email_change",
  });
  if (!verified.ok || verified.record.payload?.userId !== user.id) {
    return c.json(
      { error: "invalid_code", message: "Invalid or expired verification code" },
      HTTP_UNAUTHORIZED,
    );
  }

  const userStore = new D1UserStore(c.env.DB);
  const existing = await userStore.getByEmail(newEmail);
  if (existing && existing.id !== user.id) {
    return c.json({ error: "email_taken", message: "Email is already in use" }, HTTP_CONFLICT);
  }

  const updated = await userStore.update(user.id, {
    email: newEmail,
    emailVerifiedAt: new Date().toISOString(),
  });
  const sessionStore = new D1SessionStore(c.env.DB);
  await sessionStore.deleteAllForUser(user.id, c.get("sessionId"));
  c.set("user", updated);
  return c.json({ user: updated });
}
