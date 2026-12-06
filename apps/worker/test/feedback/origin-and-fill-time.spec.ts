import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FEEDBACK_MAX_FILL_MS, FEEDBACK_MIN_FILL_MS, type Project } from "@bitig/core";
import {
  GENERIC_FEEDBACK_SUBMISSION_ERROR,
  type FeedbackFormResponse,
} from "../../src/routes/feedback";
import { TEST_AUTH_HEADER } from "../constants";
import {
  BASE_URL,
  buildValidTimestampFields,
  createFeedbackTestContext,
  resetFeedbackTestHooks,
  uniqueIp,
} from "./helpers/context";
import type { FeedbackTestContext } from "./helpers/context";

describe("REST API: Feedback form management (BIT-176)", () => {
  let app: FeedbackTestContext["app"];
  let req: FeedbackTestContext["req"];

  beforeEach(async () => {
    ({ app, req } = await createFeedbackTestContext());
  });

  afterEach(resetFeedbackTestHooks);

  it("enforces origin checks: embeds must match allowed_origins and direct posts must come from the Bitig host", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Origin Project", key: "ORG" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Origin Form",
        allowedOrigins: ["https://allowed.example.com"],
        turnstile: false,
      },
    });
    const form = await createRes.json<FeedbackFormResponse>();
    const ts = await buildValidTimestampFields(form.publicId);

    // 1. Direct post from foreign Origin is rejected with generic error
    const badDirect = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://allowed.example.com",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Cross origin direct", body: "Nope", ...ts }),
      }),
      env,
    );
    expect(badDirect.status).toBe(400);
    expect(await badDirect.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // 2. Direct post from Bitig host Origin succeeds
    const goodDirect = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: BASE_URL,
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Same host direct", body: "Works", ...ts }),
      }),
      env,
    );
    expect(goodDirect.status).toBe(200);

    // 3. Embed post from unlisted Origin is rejected with generic error
    const badEmbed = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}?embed=1`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.com",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Bad embed origin", body: "Nope", ...ts }),
      }),
      env,
    );
    expect(badEmbed.status).toBe(400);
    expect(await badEmbed.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // 4. Embed post without Origin or Referer is rejected
    const missingOriginEmbed = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}?embed=1`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Missing embed origin", body: "Nope", ...ts }),
      }),
      env,
    );
    expect(missingOriginEmbed.status).toBe(400);

    // 5. Embed post from allowed Origin succeeds
    const goodEmbed = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}?embed=1`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://allowed.example.com",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Good embed origin", body: "Works", ...ts }),
      }),
      env,
    );
    expect(goodEmbed.status).toBe(200);

    // 6. Embed post from the Bitig origin succeeds even when it is not listed in allowed_origins: the iframe
    //    runs on the Bitig host, and frame-ancestors (not this check) limits which sites can frame the form (#BIT-182)
    const iframeEmbed = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}?embed=1`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: BASE_URL,
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Iframe embed origin", body: "Works", ...ts }),
      }),
      env,
    );
    expect(iframeEmbed.status).toBe(200);
  });

  it("enforces HMAC-signed minimum and maximum fill time (3 s to 2 h)", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Timing Project", key: "TIM" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Timing Form",
        turnstile: false,
      },
    });
    const form = await createRes.json<FeedbackFormResponse>();

    // 1. Missing timestamp/signature -> generic error
    const missingRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "No timestamp", body: "Should fail" }),
      }),
      env,
    );
    expect(missingRes.status).toBe(400);
    expect(await missingRes.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // 2. Too fast (< 3 s) -> generic error
    const fastTs = await buildValidTimestampFields(form.publicId, FEEDBACK_MIN_FILL_MS - 1_000);
    const fastRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Too fast", body: "Bot speed", ...fastTs }),
      }),
      env,
    );
    expect(fastRes.status).toBe(400);
    expect(await fastRes.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // 3. Expired (> 2 h) -> generic error
    const expiredTs = await buildValidTimestampFields(
      form.publicId,
      FEEDBACK_MAX_FILL_MS + 5_000,
    );
    const expiredRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Too old", body: "Replay attempt", ...expiredTs }),
      }),
      env,
    );
    expect(expiredRes.status).toBe(400);
    expect(await expiredRes.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // 4. Tampered signature -> generic error
    const validTs = await buildValidTimestampFields(form.publicId, 10_000);
    const tamperedRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Tampered",
          body: "Forged signature",
          _ts: validTs._ts,
          _sig: "0".repeat(64),
        }),
      }),
      env,
    );
    expect(tamperedRes.status).toBe(400);

    // 5. Extracting _ts and _sig from GET /f/:publicId page and submitting when valid succeeds
    const validRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({ title: "Human timing", body: "Filled in 10s", ...validTs }),
      }),
      env,
    );
    expect(validRes.status).toBe(200);
  });
});
