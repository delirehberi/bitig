import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { D1UserStore } from "@bitig/storage-d1";
import { parseConfig } from "../src/config";
import { createApp } from "../src/index";
import { FakeMailer } from "../src/mailer";
import { AUTH_FAIL_POLICY } from "../src/rate-limit";
import { TEST_AUTH_USER, TEST_BOOTSTRAP_EMAIL, TEST_NOSTR_PUBKEY, TEST_SESSION_SECRET } from "./constants";
import {
  BASE_URL,
  COOKIE_NAME,
  AUTHENTICATED_PATH,
  OTHER_SECRET_KEY,
  uniqueIp,
  request,
  signedLoginEvent,
  submitLogin,
  cookiePair,
  signedCookie,
} from "./helpers/session";

describe("session cookie", () => {
  it("authenticates API requests and reports the Nostr public key", async () => {
    const cookie = cookiePair(await submitLogin(await signedLoginEvent()));
    expect((await request(AUTHENTICATED_PATH, { cookie })).status).toBe(404);
    expect(await (await request("/api/auth/session", { cookie })).json()).toEqual({ user: TEST_NOSTR_PUBKEY });
  });

  it("authenticates an email-code session and reports the user profile on /api/auth/me", async () => {
    const mailer = new FakeMailer();
    const app = createApp({ mailer });
    await app.request(
      `${BASE_URL}/api/auth/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
        body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL }),
      },
      env,
    );
    const code = mailer.extractLastCode(TEST_BOOTSTRAP_EMAIL);
    const verifyRes = await app.request(
      `${BASE_URL}/api/auth/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
        body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL, code }),
      },
      env,
    );
    const cookie = cookiePair(verifyRes);
    expect((await request(AUTHENTICATED_PATH, { cookie })).status).toBe(404);
    expect(await (await request("/api/auth/session", { cookie })).json()).toEqual({ user: TEST_AUTH_USER });
    const meRes = await request("/api/auth/me", { cookie });
    expect(meRes.status).toBe(200);
    const me = await meRes.json<{ user: { email: string }; memberships: unknown[] }>();
    expect(me.user.email).toBe(TEST_BOOTSTRAP_EMAIL);
    expect(me.memberships.length).toBeGreaterThanOrEqual(1);
  });

  it("rejects another signature, tampering, and unknown session tokens", async () => {
    const anotherSecret = "another-secret-0123456789abcdef!!";
    expect(
      (await request(AUTHENTICATED_PATH, { cookie: await signedCookie("unknown-token", anotherSecret) })).status,
    ).toBe(401);
    const valid = cookiePair(await submitLogin(await signedLoginEvent()));
    expect((await request(AUTHENTICATED_PATH, { cookie: `${valid}x` })).status).toBe(401);
    expect(
      (await request(AUTHENTICATED_PATH, { cookie: await signedCookie("nonexistent-session-token") })).status,
    ).toBe(401);
  });
});

describe("session routes", () => {
  it("answers 401 without a session", async () => {
    expect((await request("/api/auth/session")).status).toBe(401);
  });

  it("clears the session cookie and deletes the server-side session on logout", async () => {
    const loginRes = await submitLogin(await signedLoginEvent());
    const cookie = cookiePair(loginRes);
    expect((await request("/api/auth/session", { cookie })).status).toBe(200);

    const res = await request("/api/auth/logout", {
      method: "POST",
      headers: { Origin: BASE_URL },
      cookie,
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie") ?? "").toMatch(new RegExp(`^${COOKIE_NAME}=;`));
    expect((await request("/api/auth/session", { cookie })).status).toBe(401);
  });
});

describe("stale and revoked sessions", () => {
  it("rejects a session when the user is disabled", async () => {
    const mailer = new FakeMailer();
    const app = createApp({ mailer });
    const suffix = crypto.randomUUID().slice(0, 6);
    const email = `disable-${suffix}@bitig.test`;
    const username = `disable-${suffix}`;

    await app.request(
      `${BASE_URL}/api/auth/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
        body: JSON.stringify({ email, username, displayName: "Disable Me" }),
      },
      env,
    );
    const code = mailer.extractLastCode(email);
    const verifyRes = await app.request(
      `${BASE_URL}/api/auth/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
        body: JSON.stringify({ email, code, organisationName: "Disable Org" }),
      },
      env,
    );
    const cookie = cookiePair(verifyRes);
    expect((await request("/api/auth/session", { cookie })).status).toBe(200);

    const userStore = new D1UserStore(env.DB);
    const user = await userStore.getByEmail(email);
    expect(user).not.toBeNull();
    await userStore.update(user?.id ?? "", { status: "disabled" });

    expect((await request("/api/auth/session", { cookie })).status).toBe(401);
  });

  it("does not count a stale session toward the failed-login budget", async () => {
    const ip = uniqueIp();
    const cookie = await signedCookie("expired-session-token");
    for (let attempt = 0; attempt <= AUTH_FAIL_POLICY.max; attempt += 1) {
      expect((await request(AUTHENTICATED_PATH, { cookie, ip })).status).toBe(401);
    }
  });
});

describe("failed-login rate limit", () => {
  it("answers 429 after repeated bad verification codes", async () => {
    const ip = uniqueIp();
    for (let attempt = 0; attempt < AUTH_FAIL_POLICY.max; attempt += 1) {
      const res = await request("/api/auth/verify", {
        ip,
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
        body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL, code: "000000" }),
      });
      expect(res.status).toBe(401);
    }
    const blocked = await request("/api/auth/verify", {
      ip,
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL, code: "000000" }),
    });
    expect(blocked.status).toBe(429);
  });

  it("answers 429 after repeated forged Nostr signatures", async () => {
    const ip = uniqueIp();
    for (let attempt = 0; attempt < AUTH_FAIL_POLICY.max; attempt += 1) {
      const event = await signedLoginEvent(OTHER_SECRET_KEY);
      const res = await request("/api/auth/nostr", {
        ip,
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
        body: JSON.stringify({ ...event, pubkey: TEST_NOSTR_PUBKEY }),
      });
      expect(res.status).toBe(401);
    }
    const blocked = await request("/api/auth/nostr", {
      ip,
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify(await signedLoginEvent()),
    });
    expect(blocked.status).toBe(429);
  });
});

describe("unconfigured sign-in", () => {
  const baseEnv = {
    ALLOWED_ORIGINS: "",
    BOOTSTRAP_ADMIN_EMAIL: TEST_BOOTSTRAP_EMAIL,
    NOSTR_AUTH_PUBKEYS: TEST_NOSTR_PUBKEY,
    SESSION_SECRET: TEST_SESSION_SECRET,
  };

  function appRequest(config: Record<string, string>, path: string, body?: unknown): Promise<Response> {
    const app = createApp({ config: parseConfig({ ...baseEnv, ...config }) });
    return Promise.resolve(
      app.fetch(
        new Request(`${BASE_URL}${path}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: BASE_URL,
            "X-Bitig-Request": "true",
            "cf-connecting-ip": uniqueIp(),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        env,
      ),
    );
  }

  it("explains a missing SESSION_SECRET on email code request", async () => {
    const res = await appRequest({ SESSION_SECRET: "" }, "/api/auth/code", { email: TEST_BOOTSTRAP_EMAIL });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      error: "sessions_not_configured",
      message: expect.stringContaining("SESSION_SECRET") as unknown,
    });
  });

  it("issues a Nostr challenge without an allowlist", async () => {
    const res = await appRequest({ NOSTR_AUTH_PUBKEYS: "" }, "/api/auth/challenge");
    expect(res.status).toBe(200);
  });

  it("explains a missing SESSION_SECRET on Nostr challenge", async () => {
    const res = await appRequest({ SESSION_SECRET: "" }, "/api/auth/challenge");
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      error: "sessions_not_configured",
      message: expect.stringContaining("SESSION_SECRET") as unknown,
    });
  });
});
