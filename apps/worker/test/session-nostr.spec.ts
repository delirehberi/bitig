import { env } from "cloudflare:workers";
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";
import { describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { D1UserStore } from "@bitig/storage-d1";
import { NOSTR_REGISTER_RATE_MAX } from "../src/routes/session";
import { TEST_NOSTR_PUBKEY, TEST_NOSTR_SECRET_KEY } from "./constants";
import {
  BASE_URL,
  COOKIE_NAME,
  OTHER_SECRET_KEY,
  uniqueIp,
  request,
  signedLoginEvent,
  submitLogin,
  cookiePair,
} from "./helpers/session";

describe("NIP-07 dashboard login", () => {
  it("sets a hardened session cookie for an authorized signature", async () => {
    const res = await submitLogin(await signedLoginEvent());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ user: TEST_NOSTR_PUBKEY });
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(new RegExp(`^${COOKIE_NAME}=`));
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Path=/");
  });

  it("rejects forged signatures, malformed events, and foreign origins", async () => {
    const event = await signedLoginEvent(OTHER_SECRET_KEY);
    expect((await submitLogin({ ...event, pubkey: TEST_NOSTR_PUBKEY })).status).toBe(401);
    expect((await submitLogin({ kind: 22242 })).status).toBe(400);
    const own = await signedLoginEvent();
    const foreign = await request("/api/auth/nostr", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.test" },
      body: JSON.stringify(own),
    });
    expect(foreign.status).toBe(403);
  });

  it("registers a non-allowlisted key as an ordinary user who must onboard", async () => {
    const secretKey = new Uint8Array(32).fill(3);
    const pubkey = getPublicKey(secretKey);
    const res = await submitLogin(await signedLoginEvent(secretKey));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: pubkey, isNewUser: true });

    const me = await request("/api/auth/me", { cookie: cookiePair(res) });
    const body = await me.json<{
      user: { platformRole: string; displayName: string; username: string };
      memberships: unknown[];
      needsOnboarding: boolean;
    }>();
    expect(body.user.platformRole).toBe("user");
    expect(body.user.displayName).toBe(`Nostr (${pubkey.slice(0, 8)})`);
    expect(body.user.username).toBe(`nostr-${pubkey.slice(0, 16)}`);
    expect(body.memberships).toEqual([]);
    expect(body.needsOnboarding).toBe(true);

    // A second sign-in reuses the same account without promoting it.
    const again = await submitLogin(await signedLoginEvent(secretKey));
    expect(again.status).toBe(200);
    const stored = await new D1UserStore(env.DB).getByEmail(`${pubkey}@nostr.local`);
    expect(stored?.platformRole).toBe("user");
  });

  it("flags only the first Nostr sign-in of a key as a new user", async () => {
    const secretKey = new Uint8Array(32).fill(9);
    const pubkey = getPublicKey(secretKey);
    const first = await submitLogin(await signedLoginEvent(secretKey));
    expect(await first.json()).toEqual({ user: pubkey, isNewUser: true });
    const returning = await submitLogin(await signedLoginEvent(secretKey));
    expect(await returning.json()).toEqual({ user: pubkey, isNewUser: false });
  });

  it("makes an allowlisted key a platform admin and default organisation owner", async () => {
    const res = await submitLogin(await signedLoginEvent());
    const me = await request("/api/auth/me", { cookie: cookiePair(res) });
    const body = await me.json<{
      user: { platformRole: string };
      memberships: { organisation: { id: string }; role: string }[];
      needsOnboarding: boolean;
    }>();
    expect(body.user.platformRole).toBe("admin");
    expect(body.memberships).toContainEqual(
      expect.objectContaining({
        organisation: expect.objectContaining({ id: DEFAULT_ORGANISATION_ID }) as unknown,
        role: "owner",
      }),
    );
    expect(body.needsOnboarding).toBe(false);
  });

  it("rate limits new Nostr registrations per IP", async () => {
    const ip = uniqueIp();
    for (let index = 0; index < NOSTR_REGISTER_RATE_MAX; index += 1) {
      const secretKey = new Uint8Array(32).fill(0x40 + index);
      const event = await signedLoginEvent(secretKey);
      const res = await request("/api/auth/nostr", {
        ip,
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
        body: JSON.stringify(event),
      });
      expect(res.status).toBe(200);
    }
    const blocked = await request("/api/auth/nostr", {
      ip,
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify(await signedLoginEvent(new Uint8Array(32).fill(0x7f))),
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).not.toBeNull();
  });

  it("consumes a challenge exactly once", async () => {
    const event = await signedLoginEvent();
    expect((await submitLogin(event)).status).toBe(200);
    expect((await submitLogin(event)).status).toBe(401);
  });

  it("rejects a changed timestamp and an expired challenge", async () => {
    const event = await signedLoginEvent();
    expect(
      (await submitLogin(finalizeEvent({ ...event, created_at: event.created_at + 1 }, TEST_NOSTR_SECRET_KEY))).status,
    ).toBe(401);

    const nonce = crypto.randomUUID();
    const createdAt = Math.floor(Date.now() / 1000) - 60;
    const stub = env.LOGIN_CHALLENGE.get(env.LOGIN_CHALLENGE.idFromName(nonce));
    await stub.issue({ origin: BASE_URL, createdAt, expiresAt: Date.now() - 1 });
    const expired = finalizeEvent(
      {
        kind: 22242,
        created_at: createdAt,
        content: "Sign in to Bitig",
        tags: [
          ["challenge", nonce],
          ["origin", BASE_URL],
          ["action", "login"],
        ],
      },
      TEST_NOSTR_SECRET_KEY,
    );
    expect((await submitLogin(expired)).status).toBe(401);
  });
});
