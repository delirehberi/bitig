import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project, Task } from "@bitig/core";
import { D1FeedbackStore } from "@bitig/storage-d1";
import {
  GENERIC_FEEDBACK_SUBMISSION_ERROR,
  setTurnstileFetch,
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

  it("verifies Turnstile tokens via siteverify when TURNSTILE_SECRET_KEY and form.turnstile are active, and skips when unconfigured or disabled", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Turnstile Project", key: "TRN" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Turnstile Form",
        turnstile: true,
      },
    });
    const form = await createRes.json<FeedbackFormResponse>();
    const ts = await buildValidTimestampFields(form.publicId);

    // 1. Default env has no TURNSTILE_SECRET_KEY -> Turnstile check is skipped even when form.turnstile = true
    const skippedRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "No key configured",
          body: "Turnstile skipped when TURNSTILE_SECRET_KEY is empty",
          ...ts,
        }),
      }),
      env,
    );
    expect(skippedRes.status).toBe(200);

    // 2. With TURNSTILE_SECRET_KEY configured and form.turnstile = true:
    const envWithTurnstile: Env = {
      ...env,
      TURNSTILE_SITE_KEY: "0x4AAAAAAATestSiteKey",
      TURNSTILE_SECRET_KEY: "0x4AAAAAAATestSecretKey",
    };

    // GET /f/:publicId embeds data-sitekey when TURNSTILE_SITE_KEY is configured
    const getPageRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`),
      envWithTurnstile,
    );
    expect(await getPageRes.text()).toContain('data-sitekey="0x4AAAAAAATestSiteKey"');

    // Missing token is rejected without calling siteverify
    let siteverifyCalls = 0;
    setTurnstileFetch((input, init) => {
      siteverifyCalls += 1;
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
      const params = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
      expect(params.get("secret")).toBe("0x4AAAAAAATestSecretKey");
      const token = params.get("response");
      return Promise.resolve(
        new Response(
          JSON.stringify({ success: token === "valid-turnstile-token" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    const missingTokenRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Missing token",
          body: "Should fail",
          ...ts,
        }),
      }),
      envWithTurnstile,
    );
    expect(missingTokenRes.status).toBe(400);
    expect(siteverifyCalls).toBe(0);

    // Invalid token rejected after siteverify returns { success: false }
    const invalidTokenRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Invalid token",
          body: "Should fail siteverify",
          "cf-turnstile-response": "bad-token",
          ...ts,
        }),
      }),
      envWithTurnstile,
    );
    expect(invalidTokenRes.status).toBe(400);
    expect(siteverifyCalls).toBe(1);
    expect(await invalidTokenRes.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // Valid token passes siteverify and creates task
    const validTokenRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Valid token",
          body: "Passes siteverify",
          "cf-turnstile-response": "valid-turnstile-token",
          ...ts,
        }),
      }),
      envWithTurnstile,
    );
    expect(validTokenRes.status).toBe(200);
    expect(siteverifyCalls).toBe(2);
  });

  it("records high spam-score submissions with outcome 'spam' and creates no task, and drops 24h duplicates", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Spam & Dup Project", key: "SPM" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Spam Filter Form",
        turnstile: false,
        bannedWords: ["buy cheap casino"],
      },
    });
    const form = await createRes.json<FeedbackFormResponse>();
    const ts = await buildValidTimestampFields(form.publicId);

    // 1. High spam score (3+ links / banned phrase) -> recorded with outcome "spam", taskId: null, no task created
    const spammerIp = uniqueIp();
    const spamRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": spammerIp,
        },
        body: JSON.stringify({
          title: "Special promo https://spam1.example.com",
          body: "Buy cheap casino deals at https://spam2.example.com and https://spam3.example.com",
          ...ts,
        }),
      }),
      env,
    );
    expect(spamRes.status).toBe(200);
    const spamJson = await spamRes.json<{ ok: boolean; taskId?: string }>();
    expect(spamJson.ok).toBe(true);
    expect(spamJson.taskId).toBeUndefined();

    const tasksAfterSpam = await (
      await req(`/api/tasks?projectId=${project.id}`, { authHeader: TEST_AUTH_HEADER })
    ).json<Task[]>();
    expect(tasksAfterSpam).toEqual([]);

    const store = new D1FeedbackStore({ db: env.DB, orgId: form.orgId });
    const entriesAfterSpam = await store.listEntries({ formId: form.id });
    expect(entriesAfterSpam).toHaveLength(1);
    expect(entriesAfterSpam[0]?.outcome).toBe("spam");
    expect(entriesAfterSpam[0]?.taskId).toBeNull();
    expect(entriesAfterSpam[0]?.spamScore).toBeGreaterThanOrEqual(100);

    // 2. Duplicate guard: same ip_hash and body_hash within 24h is silently dropped
    const visitorIp = uniqueIp();
    const firstValidRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": visitorIp,
        },
        body: JSON.stringify({
          title: "Search bar loses focus",
          body: "Typing in the search bar loses focus after the first character.",
          ...ts,
        }),
      }),
      env,
    );
    expect(firstValidRes.status).toBe(200);

    const duplicateRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": visitorIp,
        },
        body: JSON.stringify({
          title: "  Search bar   loses focus ",
          body: "Typing in the search bar loses focus after the first character.",
          ...ts,
        }),
      }),
      env,
    );
    expect(duplicateRes.status).toBe(200);
    const dupJson = await duplicateRes.json<{ ok: boolean; taskId?: string }>();
    expect(dupJson.ok).toBe(true);
    expect(dupJson.taskId).toBeUndefined();

    // Only 1 task was created from the two identical submissions
    const tasksAfterDup = await (
      await req(`/api/tasks?projectId=${project.id}`, { authHeader: TEST_AUTH_HEADER })
    ).json<Task[]>();
    expect(tasksAfterDup).toHaveLength(1);
    expect(await store.listEntries({ formId: form.id })).toHaveLength(2); // 1 spam + 1 pending
  });
});
