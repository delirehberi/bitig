import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FEEDBACK_PENDING_CAP, type Project, type Task } from "@bitig/core";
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

  it("enforces RateLimiter DO limits: 5 per 10 min per IP per form and 60 per hour per form (429 with generic error)", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Rate Limit Project", key: "RLM" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Rate Limited Form",
        turnstile: false,
      },
    });
    const form = await createRes.json<FeedbackFormResponse>();
    const ts = await buildValidTimestampFields(form.publicId);

    // 1. Per-IP per-form limit: 5 allowed within 10 minutes, 6th returns 429
    const singleIp = uniqueIp();
    for (let i = 1; i <= 5; i++) {
      const res = await app.fetch(
        new Request(`${BASE_URL}/f/${form.publicId}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "cf-connecting-ip": singleIp,
          },
          body: JSON.stringify({
            title: `IP Submission ${String(i)}`,
            body: `Unique body ${String(i)}`,
            ...ts,
          }),
        }),
        env,
      );
      expect(res.status).toBe(200);
    }

    const sixthFromSameIp = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": singleIp,
        },
        body: JSON.stringify({
          title: "IP Submission 6",
          body: "Should be rate limited",
          ...ts,
        }),
      }),
      env,
    );
    expect(sixthFromSameIp.status).toBe(429);
    expect(Number(sixthFromSameIp.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await sixthFromSameIp.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // 2. Per-form limit: 60 per hour across distinct IPs (5 already consumed above, send 55 more)
    for (let i = 6; i <= 60; i++) {
      const res = await app.fetch(
        new Request(`${BASE_URL}/f/${form.publicId}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "cf-connecting-ip": uniqueIp(),
          },
          body: JSON.stringify({
            title: `Form Submission ${String(i)}`,
            body: `Distinct IP body ${String(i)}`,
            ...ts,
          }),
        }),
        env,
      );
      expect(res.status).toBe(200);
    }

    // 61st request on the form (even from a brand-new IP) returns 429
    const sixtyFirst = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Form Submission 61",
          body: "Exceeds 60/hour form cap",
          ...ts,
        }),
      }),
      env,
    );
    expect(sixtyFirst.status).toBe(429);
    expect(await sixtyFirst.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });
  });

  it("refuses submissions when the form already has 500 pending entries", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Pending Cap Project", key: "CAP" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Capped Form",
        turnstile: false,
      },
    });
    const form = await createRes.json<FeedbackFormResponse>();

    // Seed 500 pending entries in batches
    const now = Date.now();
    const statements = Array.from({ length: FEEDBACK_PENDING_CAP }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO `feedback_entries` (`id`, `form_id`, `org_id`, `project_id`, `outcome`, `spam_score`, `created_at`) VALUES (?, ?, ?, ?, 'pending', 0, ?)",
      ).bind(
        `01950000-0000-7000-8000-${String(i).padStart(12, "0")}`,
        form.id,
        form.orgId,
        form.projectId,
        now,
      ),
    );
    await env.DB.batch(statements);

    const ts = await buildValidTimestampFields(form.publicId);
    const res = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Over the 500 pending cap",
          body: "Should be refused with generic error",
          ...ts,
        }),
      }),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    const tasksRes = await req(`/api/tasks?projectId=${project.id}`, {
      authHeader: TEST_AUTH_HEADER,
    });
    expect(await tasksRes.json<Task[]>()).toEqual([]);
  });
});
