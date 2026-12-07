import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/index";
import { FakeMailer } from "../src/mailer";
import { TEST_AUTH_USER, TEST_BOOTSTRAP_EMAIL } from "./constants";
import { BASE_URL, uniqueIp } from "./helpers/session";

describe("one-time email code sign-in and registration", () => {
  function createMailerApp() {
    const mailer = new FakeMailer();
    const app = createApp({ mailer });
    const appReq = (path: string, init: RequestInit & { ip?: string; cookie?: string } = {}) => {
      const headers = new Headers(init.headers);
      headers.set("cf-connecting-ip", init.ip ?? uniqueIp());
      if (init.cookie !== undefined) headers.set("Cookie", init.cookie);
      return Promise.resolve(app.fetch(new Request(`${BASE_URL}${path}`, { ...init, headers }), env));
    };
    return { mailer, appReq };
  }

  it("signs in the bootstrap admin with a 6-digit code and sets a server-side session cookie", async () => {
    const { mailer, appReq } = createMailerApp();
    const codeRes = await appReq("/api/auth/code", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL }),
    });
    expect(codeRes.status).toBe(200);
    expect(await codeRes.json()).toEqual({ status: "sent" });

    const code = mailer.extractLastCode(TEST_BOOTSTRAP_EMAIL);
    expect(code).toMatch(/^\d{6}$/);

    const verifyRes = await appReq("/api/auth/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL, code }),
    });
    expect(verifyRes.status).toBe(200);
    const payload = await verifyRes.json<{
      user: string;
      profile: { email: string; platformRole: string };
      needsOnboarding: boolean;
    }>();
    expect(payload.user).toBe(TEST_AUTH_USER);
    expect(payload.profile.email).toBe(TEST_BOOTSTRAP_EMAIL);
    expect(payload.profile.platformRole).toBe("admin");
    expect(payload.needsOnboarding).toBe(false);

    // Code is single-use
    const replayRes = await appReq("/api/auth/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL, code }),
    });
    expect(replayRes.status).toBe(401);
  });

  it("returns 200 without sending email when requesting a code for an unknown address", async () => {
    const { mailer, appReq } = createMailerApp();
    const res = await appReq("/api/auth/code", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({ email: "nobody@bitig.test" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "sent" });
    expect(mailer.sent).toHaveLength(0);
  });

  it("burns the code after 5 wrong verification guesses", async () => {
    const { mailer, appReq } = createMailerApp();
    await appReq("/api/auth/code", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL }),
    });
    const realCode = mailer.extractLastCode(TEST_BOOTSTRAP_EMAIL) ?? "000000";
    const wrongCode = realCode === "999999" ? "888888" : "999999";

    for (let i = 0; i < 5; i += 1) {
      const wrongRes = await appReq("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
        body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL, code: wrongCode }),
      });
      expect(wrongRes.status).toBe(401);
    }

    // Even the real code now fails because attempts >= 5
    const afterLockout = await appReq("/api/auth/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({ email: TEST_BOOTSTRAP_EMAIL, code: realCode }),
    });
    expect(afterLockout.status).toBe(401);
  });

  it("registers a new user and flags needsOnboarding when no organisation exists yet", async () => {
    const { mailer, appReq } = createMailerApp();
    const suffix = crypto.randomUUID().slice(0, 6);
    const email = `newuser-${suffix}@bitig.test`;
    const username = `newuser-${suffix}`;

    const regRes = await appReq("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({
        email,
        username,
        displayName: "New Person",
      }),
    });
    expect(regRes.status).toBe(200);

    const code = mailer.extractLastCode(email);
    expect(code).toMatch(/^\d{6}$/);

    const verifyRes = await appReq("/api/auth/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify({ email, code }),
    });
    expect(verifyRes.status).toBe(200);
    const body = await verifyRes.json<{
      user: string;
      memberships: unknown[];
      needsOnboarding: boolean;
    }>();
    expect(body.user).toBe(username);
    expect(body.memberships).toHaveLength(0);
    expect(body.needsOnboarding).toBe(true);
  });

  it("flags a first registration as new, and a re-registration or code sign-in of that email as returning", async () => {
    const { mailer, appReq } = createMailerApp();
    const suffix = crypto.randomUUID().slice(0, 6);
    const email = `isnew-${suffix}@bitig.test`;
    const username = `isnew-${suffix}`;
    const jsonHeaders = { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" };

    await appReq("/api/auth/register", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ email, username, displayName: "Signal Person" }),
    });
    const registrationRes = await appReq("/api/auth/verify", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ email, code: mailer.extractLastCode(email) }),
    });
    expect(await registrationRes.json()).toMatchObject({ isNewUser: true });

    // Submitting the same email to /register issues a sign-in code, so the account is not revealed as existing.
    const reRegisterRes = await appReq("/api/auth/register", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ email, username: `${username}-b`, displayName: "Signal Person" }),
    });
    expect(reRegisterRes.status).toBe(200);
    const reRegisterCode = mailer.extractLastCode(email);
    const reRegisterVerify = await appReq("/api/auth/verify", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ email, code: reRegisterCode }),
    });
    expect(await reRegisterVerify.json()).toMatchObject({ user: username, isNewUser: false });

    await appReq("/api/auth/code", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ email }),
    });
    const signInVerify = await appReq("/api/auth/verify", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ email, code: mailer.extractLastCode(email) }),
    });
    expect(await signInVerify.json()).toMatchObject({ isNewUser: false });
  });
});
