import { exports } from "cloudflare:workers";
import { generateSignedCookie } from "hono/cookie";
import { finalizeEvent, type EventTemplate } from "nostr-tools/pure";
import { expect } from "vitest";
import { SESSION_COOKIE } from "../../src/session";
import { TEST_NOSTR_SECRET_KEY, TEST_SESSION_SECRET } from "../constants";

export const BASE_URL = "https://bitig.test";

export const COOKIE_NAME = `__Host-${SESSION_COOKIE}`;

export const AUTHENTICATED_PATH = "/api/missing";

export const OTHER_SECRET_KEY = new Uint8Array(32).fill(2);

let ipCounter = 0;

export function uniqueIp(): string {
  ipCounter += 1;
  return `198.51.100.${String(ipCounter)}`;
}

export function request(path: string, init: RequestInit & { ip?: string; cookie?: string } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", init.ip ?? uniqueIp());
  if (init.cookie !== undefined) headers.set("Cookie", init.cookie);
  return exports.default.fetch(new Request(`${BASE_URL}${path}`, { ...init, headers }));
}

export async function signedLoginEvent(secretKey: Uint8Array = TEST_NOSTR_SECRET_KEY) {
  const challenge = await request("/api/auth/challenge", {
    method: "POST",
    headers: { Origin: BASE_URL, "X-Bitig-Request": "true" },
  });
  expect(challenge.status).toBe(200);
  const body = await challenge.json<{ event: EventTemplate }>();
  return finalizeEvent(body.event, secretKey);
}

export function submitLogin(event: unknown): Promise<Response> {
  return request("/api/auth/nostr", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
    body: JSON.stringify(event),
  });
}

export function cookiePair(res: Response): string {
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

export async function signedCookie(rawToken: string, secret = TEST_SESSION_SECRET): Promise<string> {
  const header = await generateSignedCookie(SESSION_COOKIE, rawToken, secret, {
    prefix: "host",
    secure: true,
    path: "/",
  });
  return header.split(";")[0] ?? "";
}
