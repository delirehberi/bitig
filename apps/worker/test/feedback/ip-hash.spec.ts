import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@bitig/core";
import { D1FeedbackStore } from "@bitig/storage-d1";
import {
  GENERIC_FEEDBACK_SUBMISSION_ERROR,
  computeFeedbackIpHash,
  type FeedbackFormResponse,
} from "../../src/routes/feedback";
import { TEST_AUTH_HEADER } from "../constants";
import {
  BASE_URL,
  buildValidTimestampFields,
  createFeedbackTestContext,
  resetFeedbackTestHooks,
} from "./helpers/context";
import type { FeedbackTestContext } from "./helpers/context";

describe("REST API: Feedback form management (BIT-176)", () => {
  let app: FeedbackTestContext["app"];
  let req: FeedbackTestContext["req"];

  beforeEach(async () => {
    ({ app, req } = await createFeedbackTestContext());
  });

  afterEach(resetFeedbackTestHooks);

  it("stores IP only as an HMAC (FEEDBACK_IP_SECRET or derived from SESSION_SECRET) and supports blocking/unblocking an ip_hash per form", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "IP HMAC Project", key: "IPM" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "IP Block Form",
        turnstile: false,
      },
    });
    const form = await createRes.json<FeedbackFormResponse>();

    const customEnv: Env = {
      ...env,
      FEEDBACK_IP_SECRET: "dedicated-feedback-ip-hmac-secret",
    };

    const rawClientIp = "203.0.113.77";
    const expectedIpHash = await computeFeedbackIpHash(rawClientIp, {
      FEEDBACK_IP_SECRET: "dedicated-feedback-ip-hmac-secret",
      SESSION_SECRET: env.SESSION_SECRET,
    });
    const sessionDerivedHash = await computeFeedbackIpHash(rawClientIp, {
      FEEDBACK_IP_SECRET: "",
      SESSION_SECRET: env.SESSION_SECRET,
    });
    expect(expectedIpHash).not.toBe(sessionDerivedHash);
    expect(expectedIpHash).not.toContain(rawClientIp);

    const ts = await buildValidTimestampFields(form.publicId, 5_000, {
      FEEDBACK_IP_SECRET: "dedicated-feedback-ip-hmac-secret",
      SESSION_SECRET: env.SESSION_SECRET,
    });

    // Submit once from rawClientIp
    const firstSubmit = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": rawClientIp,
        },
        body: JSON.stringify({
          title: "Initial submission from 203.0.113.77",
          body: "Checking IP HMAC storage.",
          ...ts,
        }),
      }),
      customEnv,
    );
    expect(firstSubmit.status).toBe(200);

    const store = new D1FeedbackStore({ db: env.DB, orgId: form.orgId });
    const entries = await store.listEntries({ formId: form.id });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.ipHash).toBe(expectedIpHash);

    // Block this ip_hash on the form via POST /api/feedback-forms/:id/block-ip
    const blockRes = await req(`/api/feedback-forms/${form.id}/block-ip`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { ipHash: expectedIpHash },
    });
    expect(blockRes.status).toBe(200);
    const blockedForm = await blockRes.json<FeedbackFormResponse>();
    expect(blockedForm.blockedIpHashes).toEqual([expectedIpHash]);

    // Subsequent submission from the blocked IP is rejected with generic error
    const blockedSubmit = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": rawClientIp,
        },
        body: JSON.stringify({
          title: "Second submission from blocked IP",
          body: "Should be refused before creating a task.",
          ...ts,
        }),
      }),
      customEnv,
    );
    expect(blockedSubmit.status).toBe(400);
    expect(await blockedSubmit.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // Unblock via POST /api/feedback-forms/:id/unblock-ip
    const unblockRes = await req(`/api/feedback-forms/${form.id}/unblock-ip`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { ipHash: expectedIpHash },
    });
    expect(unblockRes.status).toBe(200);
    const unblockedForm = await unblockRes.json<FeedbackFormResponse>();
    expect(unblockedForm.blockedIpHashes).toBeUndefined();

    // Submission from the unblocked IP succeeds again
    const afterUnblockSubmit = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": rawClientIp,
        },
        body: JSON.stringify({
          title: "Third submission after unblock",
          body: "Works again now that IP hash is unblocked.",
          ...ts,
        }),
      }),
      customEnv,
    );
    expect(afterUnblockSubmit.status).toBe(200);
  });
});
