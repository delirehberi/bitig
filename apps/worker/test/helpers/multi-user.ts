import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { Organisation, User } from "@bitig/core";
import { createApp } from "../../src/index";
import { FakeMailer } from "../../src/mailer";
import { resetD1Schema } from "./d1-migrations";

const BASE_URL = "https://bitig.test";

let ipCounter = 0;

function uniqueIp(): string {
  ipCounter += 1;
  return `192.0.2.${String(ipCounter)}`;
}

export function cookiePair(res: Response): string {
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

export let mailer: FakeMailer;

let app: ReturnType<typeof createApp>;

export const setUp = async () => {
    mailer = new FakeMailer();
    app = createApp({ mailer });
    await resetD1Schema(env.DB);
  };

export function req(
  path: string,
  init: RequestInit & { cookie?: string; token?: string; org?: string; bodyJson?: unknown } = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", uniqueIp());
  headers.set("Origin", BASE_URL);
  headers.set("X-Bitig-Request", "true");
  if (init.cookie) headers.set("Cookie", init.cookie);
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  if (init.org) headers.set("X-Bitig-Org", init.org);
  const requestInit: RequestInit = { ...init, headers };
  if (init.bodyJson !== undefined) {
    headers.set("Content-Type", "application/json");
    requestInit.body = JSON.stringify(init.bodyJson);
  }
  return Promise.resolve(app.fetch(new Request(`${BASE_URL}${path}`, requestInit), env));
}

export async function registerAndVerify(input: {
  email: string;
  username: string;
  displayName: string;
  organisationName?: string;
  inviteToken?: string;
}) {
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
