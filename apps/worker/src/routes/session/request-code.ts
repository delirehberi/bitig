import { normalizeEmail } from "@bitig/core";
import { D1AuthCodeStore, D1UserStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { z } from "zod";
import { generateSixDigitCode, sha256Hex } from "../../auth-crypto";
import { ensureBootstrap } from "../../bootstrap";
import type { AppEnv } from "../../index";
import { buildSignInCodeEmail } from "../../mailer";
import { getClientIp } from "../../rate-limit";
import { sessionsUnavailable, tooManyRequests } from "./common";
import type { RegisterSchema } from "./email-schemas";
import { checkEmailAndIpRateLimit } from "./rate-limits";

const HTTP_CONFLICT = 409;

interface CodeRequest {
  readonly email: string;
  readonly purpose: "sign_in" | "register";
  readonly payload?: { username?: string; displayName?: string; inviteToken?: string } | undefined;
}

async function sendCode(c: Context<AppEnv>, { email, purpose, payload }: CodeRequest): Promise<void> {
  const code = generateSixDigitCode();
  await new D1AuthCodeStore(c.env.DB).issue({
    email,
    codeHash: await sha256Hex(code),
    purpose,
    ...(payload ? { payload } : {}),
  });
  await c.get("mailer").send(buildSignInCodeEmail(email, code));
}

export async function requestSignInCode(c: Context<AppEnv>, rawEmail: string) {
  const unavailable = sessionsUnavailable(c);
  if (unavailable) return unavailable;

  const email = normalizeEmail(rawEmail);
  const resetSeconds = await checkEmailAndIpRateLimit(c.env, getClientIp(c), email);
  if (resetSeconds !== null) return tooManyRequests(c, resetSeconds);

  await ensureBootstrap(c.env.DB, c.get("config"));
  const user = await new D1UserStore(c.env.DB).getByEmail(email);
  if (user?.status === "active") await sendCode(c, { email, purpose: "sign_in" });

  // Always return the same response so account existence cannot be probed.
  return c.json({ status: "sent" });
}

export async function registerWithEmail(c: Context<AppEnv>, input: z.output<typeof RegisterSchema>) {
  const unavailable = sessionsUnavailable(c);
  if (unavailable) return unavailable;

  const email = normalizeEmail(input.email);
  const username = input.username.trim().toLowerCase();
  const displayName = input.displayName.trim();

  const resetSeconds = await checkEmailAndIpRateLimit(c.env, getClientIp(c), email);
  if (resetSeconds !== null) return tooManyRequests(c, resetSeconds);

  await ensureBootstrap(c.env.DB, c.get("config"));
  const userStore = new D1UserStore(c.env.DB);
  const [existingEmail, existingUsername] = await Promise.all([
    userStore.getByEmail(email),
    userStore.getByUsername(username),
  ]);

  if (!existingEmail && existingUsername) {
    return c.json({ error: "username_taken", message: "Username is already taken" }, HTTP_CONFLICT);
  }

  const invite = input.inviteToken ? { inviteToken: input.inviteToken } : undefined;
  if (!existingEmail) {
    await sendCode(c, { email, purpose: "register", payload: { username, displayName, ...invite } });
  } else if (existingEmail.status === "active") {
    await sendCode(c, { email, purpose: "sign_in", payload: invite });
  }
  return c.json({ status: "sent" });
}
