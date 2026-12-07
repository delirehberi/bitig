import { env } from "cloudflare:workers";
import { finalizeEvent, getPublicKey, type EventTemplate } from "nostr-tools/pure";
import { describe, expect, it } from "vitest";
import { D1SessionStore, D1UserStore } from "@bitig/storage-d1";
import { sha256Hex } from "../src/auth-crypto";
import { createApp } from "../src/index";
import type { NostrProfileFetcher } from "../src/nostr-profile";
import { NOSTR_SYNC_RATE_MAX } from "../src/routes/me";
import { BASE_URL, uniqueIp, cookiePair, signedCookie } from "./helpers/session";

describe("Nostr profile fill on sign-in", () => {
  function createProfileApp(fetcher: NostrProfileFetcher) {
    const app = createApp({ nostrProfileFetcher: fetcher });
    // No execution context here, so the background sync is awaited before the response returns.
    return (path: string, init: RequestInit & { cookie?: string } = {}) => {
      const headers = new Headers(init.headers);
      headers.set("cf-connecting-ip", uniqueIp());
      if (init.cookie !== undefined) headers.set("Cookie", init.cookie);
      return Promise.resolve(app.fetch(new Request(`${BASE_URL}${path}`, { ...init, headers }), env));
    };
  }

  async function signIn(appReq: ReturnType<typeof createProfileApp>, secretKey: Uint8Array) {
    const challenge = await appReq("/api/auth/challenge", {
      method: "POST",
      headers: { Origin: BASE_URL, "X-Bitig-Request": "true" },
    });
    const { event } = await challenge.json<{ event: EventTemplate }>();
    return appReq("/api/auth/nostr", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL, "X-Bitig-Request": "true" },
      body: JSON.stringify(finalizeEvent(event, secretKey)),
    });
  }

  it("fills the placeholder name, avatar, and verified NIP-05 of a new account", async () => {
    const secretKey = new Uint8Array(32).fill(0x21);
    const pubkey = getPublicKey(secretKey);
    const appReq = createProfileApp({
      fetchProfile: (key) =>
        Promise.resolve(
          key === pubkey
            ? { displayName: "Dana", avatarUrl: "https://cdn.test/dana.png", nip05: "dana@example.com" }
            : null,
        ),
    });
    const res = await signIn(appReq, secretKey);
    expect(res.status).toBe(200);
    const stored = await new D1UserStore(env.DB).getByEmail(`${pubkey}@nostr.local`);
    expect(stored).toMatchObject({
      displayName: "Dana",
      avatarUrl: "https://cdn.test/dana.png",
      nip05: "dana@example.com",
    });
  });

  it("keeps fields the user already set and still signs in when the lookup fails", async () => {
    const secretKey = new Uint8Array(32).fill(0x22);
    const pubkey = getPublicKey(secretKey);
    const first = await signIn(createProfileApp({ fetchProfile: () => Promise.resolve(null) }), secretKey);
    expect(first.status).toBe(200);
    const store = new D1UserStore(env.DB);
    const created = await store.getByEmail(`${pubkey}@nostr.local`);
    if (!created) throw new Error("expected the Nostr account to exist");
    await store.update(created.id, { displayName: "Picked By Me" });

    const failing = await signIn(
      createProfileApp({ fetchProfile: () => Promise.reject(new Error("relays down")) }),
      secretKey,
    );
    expect(failing.status).toBe(200);

    await signIn(
      createProfileApp({
        fetchProfile: () => Promise.resolve({ displayName: "Relay Name", avatarUrl: "https://cdn.test/e.png" }),
      }),
      secretKey,
    );
    expect(await store.getById(created.id)).toMatchObject({
      displayName: "Picked By Me",
      avatarUrl: "https://cdn.test/e.png",
    });
  });
});

describe("POST /api/me/nostr/sync", () => {
  const SCRIPT_HEADERS = { Origin: BASE_URL, "X-Bitig-Request": "true" };

  function appFor(fetcher: NostrProfileFetcher) {
    const app = createApp({ nostrProfileFetcher: fetcher });
    return (path: string, init: RequestInit & { cookie?: string } = {}) => {
      const headers = new Headers(init.headers);
      headers.set("cf-connecting-ip", uniqueIp());
      if (init.cookie !== undefined) headers.set("Cookie", init.cookie);
      return Promise.resolve(app.fetch(new Request(`${BASE_URL}${path}`, { ...init, headers }), env));
    };
  }

  async function nostrCookie(secretKey: Uint8Array): Promise<string> {
    const appReq = appFor({ fetchProfile: () => Promise.resolve(null) });
    const challenge = await appReq("/api/auth/challenge", { method: "POST", headers: SCRIPT_HEADERS });
    const { event } = await challenge.json<{ event: EventTemplate }>();
    const res = await appReq("/api/auth/nostr", {
      method: "POST",
      headers: { ...SCRIPT_HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(finalizeEvent(event, secretKey)),
    });
    expect(res.status).toBe(200);
    return cookiePair(res);
  }

  it("fills empty fields and reports which ones changed", async () => {
    const cookie = await nostrCookie(new Uint8Array(32).fill(0x31));
    const appReq = appFor({
      fetchProfile: () => Promise.resolve({ displayName: "Erin", nip05: "erin@example.com" }),
    });
    const res = await appReq("/api/me/nostr/sync", { method: "POST", headers: SCRIPT_HEADERS, cookie });
    expect(res.status).toBe(200);
    const body = await res.json<{ user: { displayName: string; nip05?: string }; found: boolean; updated: string[] }>();
    expect(body.found).toBe(true);
    expect(body.updated).toEqual(["displayName", "nip05"]);
    expect(body.user).toMatchObject({ displayName: "Erin", nip05: "erin@example.com" });

    const again = await appReq("/api/me/nostr/sync", { method: "POST", headers: SCRIPT_HEADERS, cookie });
    expect(await again.json()).toMatchObject({ found: true, updated: [] });
  });

  it("reports when no profile was found", async () => {
    const cookie = await nostrCookie(new Uint8Array(32).fill(0x32));
    const res = await appFor({ fetchProfile: () => Promise.resolve(null) })("/api/me/nostr/sync", {
      method: "POST",
      headers: SCRIPT_HEADERS,
      cookie,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ found: false, updated: [] });
  });

  it("rejects signed-out callers and non-Nostr accounts", async () => {
    const appReq = appFor({ fetchProfile: () => Promise.resolve(null) });
    expect((await appReq("/api/me/nostr/sync", { method: "POST", headers: SCRIPT_HEADERS })).status).toBe(401);

    const user = await new D1UserStore(env.DB).create({
      email: "frank@example.com",
      username: "frank",
      displayName: "Frank",
    });
    const sessionId = crypto.randomUUID();
    await new D1SessionStore(env.DB).create({
      id: await sha256Hex(sessionId),
      userId: user.id,
      expiresAt: Date.now() + 60_000,
    });
    const res = await appReq("/api/me/nostr/sync", {
      method: "POST",
      headers: SCRIPT_HEADERS,
      cookie: await signedCookie(sessionId),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "not_nostr_account" });
  });

  it("rate limits repeated syncs per account", async () => {
    const cookie = await nostrCookie(new Uint8Array(32).fill(0x33));
    const appReq = appFor({ fetchProfile: () => Promise.resolve(null) });
    for (let attempt = 0; attempt < NOSTR_SYNC_RATE_MAX; attempt += 1) {
      expect((await appReq("/api/me/nostr/sync", { method: "POST", headers: SCRIPT_HEADERS, cookie })).status).toBe(
        200,
      );
    }
    const blocked = await appReq("/api/me/nostr/sync", { method: "POST", headers: SCRIPT_HEADERS, cookie });
    expect(blocked.status).toBe(429);
  });
});
