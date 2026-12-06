import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { Organisation, User } from "@bitig/core";
import { createApp } from "../../../src/index";
import { FakeMailer } from "../../../src/mailer";
import {
  setFeedbackAbuseCheckHook,
  setTurnstileFetch,
  signFeedbackTimestamp,
} from "../../../src/routes/feedback";
import { FEEDBACK_SCHEMA_STATEMENTS } from "./schema";

export const BASE_URL = "https://bitig.test";

let ipCounter = 0;
export function uniqueIp(): string {
  ipCounter += 1;
  return `198.51.100.${String(ipCounter)}`;
}

export function cookiePair(res: Response): string {
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

export type FeedbackRequestInit = RequestInit & {
  cookie?: string;
  token?: string;
  authHeader?: string;
  org?: string;
  origin?: string | null;
  bodyJson?: unknown;
};

export interface RegisterInput {
  email: string;
  username: string;
  displayName: string;
  organisationName?: string;
  inviteToken?: string;
}

type RequestFn = (path: string, init?: FeedbackRequestInit) => Promise<Response>;

function applyOrigin(headers: Headers, origin: string | null | undefined): void {
  if (origin === undefined) {
    headers.set("Origin", BASE_URL);
    return;
  }
  if (origin !== null) headers.set("Origin", origin);
}

function applyAuth(headers: Headers, init: FeedbackRequestInit): void {
  if (init.cookie) headers.set("Cookie", init.cookie);
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  if (init.authHeader) headers.set("Authorization", init.authHeader);
  if (init.org) headers.set("X-Bitig-Org", init.org);
}

function buildRequestInit(init: FeedbackRequestInit): RequestInit {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", uniqueIp());
  applyOrigin(headers, init.origin);
  headers.set("X-Bitig-Request", "true");
  applyAuth(headers, init);
  const requestInit: RequestInit = { ...init, headers };
  if (init.bodyJson !== undefined) {
    headers.set("Content-Type", "application/json");
    requestInit.body = JSON.stringify(init.bodyJson);
  }
  return requestInit;
}

async function registerAndVerifyWith(req: RequestFn, mailer: FakeMailer, input: RegisterInput) {
  const reg = await req("/api/auth/register", {
    method: "POST",
    bodyJson: input,
  });
  expect(reg.status).toBe(200);
  const code = mailer.extractLastCode(input.email);
  expect(code).toMatch(/^\d{6}$/);
  const verify = await req("/api/auth/verify", {
    method: "POST",
    bodyJson: {
      email: input.email,
      code,
      ...(input.organisationName ? { organisationName: input.organisationName } : {}),
      ...(input.inviteToken ? { inviteToken: input.inviteToken } : {}),
    },
  });
  expect(verify.status).toBe(200);
  const cookie = cookiePair(verify);
  const json = await verify.json<{
    user: string;
    profile: User;
    memberships: { organisation: Organisation; role: string }[];
    needsOnboarding: boolean;
  }>();
  return { cookie, ...json };
}

/** beforeEach setup: a fresh app + FakeMailer and a freshly recreated D1 schema. */
export async function createFeedbackTestContext() {
  const mailer = new FakeMailer();
  const app = createApp({ mailer });
  await env.DB.batch(FEEDBACK_SCHEMA_STATEMENTS.map((sql) => env.DB.prepare(sql)));

  const req = (path: string, init: FeedbackRequestInit = {}): Promise<Response> =>
    Promise.resolve(app.fetch(new Request(`${BASE_URL}${path}`, buildRequestInit(init)), env));
  const registerAndVerify = (input: RegisterInput) => registerAndVerifyWith(req, mailer, input);

  return { app, mailer, req, registerAndVerify };
}

export type FeedbackTestContext = Awaited<ReturnType<typeof createFeedbackTestContext>>;

/** afterEach teardown: clear the abuse-check and Turnstile overrides set by individual tests. */
export function resetFeedbackTestHooks(): void {
  setFeedbackAbuseCheckHook(undefined);
  setTurnstileFetch(undefined);
}

export async function buildValidTimestampFields(
  publicId: string,
  elapsedMs = 5_000,
  config?: { FEEDBACK_IP_SECRET?: string; SESSION_SECRET?: string },
): Promise<{ _ts: string; _sig: string }> {
  const tsMs = Date.now() - elapsedMs;
  const sig = await signFeedbackTimestamp(publicId, tsMs, {
    FEEDBACK_IP_SECRET: config?.FEEDBACK_IP_SECRET ?? "",
    SESSION_SECRET: config?.SESSION_SECRET ?? env.SESSION_SECRET,
  });
  return { _ts: String(tsMs), _sig: sig };
}
