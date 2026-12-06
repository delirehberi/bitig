import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FEEDBACK_PURGE_RETENTION_MS, type Project } from "@bitig/core";
import { D1FeedbackStore } from "@bitig/storage-d1";
import workerDefault, { runScheduledFeedbackCleanup, scheduled } from "../../src/index";
import type { FeedbackFormResponse } from "../../src/routes/feedback";
import { TEST_AUTH_HEADER } from "../constants";
import { createFeedbackTestContext, resetFeedbackTestHooks } from "./helpers/context";
import type { FeedbackTestContext } from "./helpers/context";

describe("REST API: Feedback form management (BIT-176)", () => {
  let req: FeedbackTestContext["req"];

  beforeEach(async () => {
    ({ req } = await createFeedbackTestContext());
  });

  afterEach(resetFeedbackTestHooks);

  it("purges rejected and spam feedback_entries older than 30 days in the scheduled cron handler (#BIT-179)", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Cleanup Project", key: "CLN" },
    });
    const project = await projectRes.json<Project>();

    const formRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Cleanup Form", turnstile: false },
    });
    const form = await formRes.json<FeedbackFormResponse>();

    const nowMs = Date.parse("2026-11-13T03:00:00.000Z");
    const olderThan30DaysMs = nowMs - FEEDBACK_PURGE_RETENTION_MS - 60_000;
    const within30DaysMs = nowMs - FEEDBACK_PURGE_RETENTION_MS + 60_000;

    const oldRejectedId = "01960000-0000-7000-8000-000000000001";
    const oldSpamId = "01960000-0000-7000-8000-000000000002";
    const recentRejectedId = "01960000-0000-7000-8000-000000000003";
    const recentSpamId = "01960000-0000-7000-8000-000000000004";
    const oldPendingId = "01960000-0000-7000-8000-000000000005";
    const oldApprovedId = "01960000-0000-7000-8000-000000000006";
    const oldMergedId = "01960000-0000-7000-8000-000000000007";

    const rows: readonly [string, string, number][] = [
      [oldRejectedId, "rejected", olderThan30DaysMs],
      [oldSpamId, "spam", olderThan30DaysMs],
      [recentRejectedId, "rejected", within30DaysMs],
      [recentSpamId, "spam", within30DaysMs],
      [oldPendingId, "pending", olderThan30DaysMs],
      [oldApprovedId, "approved", olderThan30DaysMs],
      [oldMergedId, "merged", olderThan30DaysMs],
    ];

    await env.DB.batch(
      rows.map(([id, outcome, createdAt]) =>
        env.DB.prepare(
          "INSERT INTO `feedback_entries` (`id`, `form_id`, `org_id`, `project_id`, `outcome`, `spam_score`, `created_at`) VALUES (?, ?, ?, ?, ?, 0, ?)",
        ).bind(id, form.id, form.orgId, form.projectId, outcome, createdAt),
      ),
    );

    // Run the Worker's scheduled handler at nowMs
    expect(typeof workerDefault.scheduled).toBe("function");
    const waitUntilPromises: Promise<unknown>[] = [];
    const controller = {
      scheduledTime: nowMs,
      cron: "0 3 * * *",
      noRetry: () => undefined,
    } as unknown as ScheduledController;
    const ctx = {
      waitUntil: (promise: Promise<unknown>) => {
        waitUntilPromises.push(promise);
      },
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;

    await scheduled(controller, env, ctx);
    await Promise.all(waitUntilPromises);

    const store = new D1FeedbackStore({ db: env.DB, orgId: form.orgId });
    const remaining = await store.listEntries({ formId: form.id });
    const remainingIds = remaining.map((e) => e.id);

    expect(remainingIds).not.toContain(oldRejectedId);
    expect(remainingIds).not.toContain(oldSpamId);
    expect(remainingIds).toContain(recentRejectedId);
    expect(remainingIds).toContain(recentSpamId);
    expect(remainingIds).toContain(oldPendingId);
    expect(remainingIds).toContain(oldApprovedId);
    expect(remainingIds).toContain(oldMergedId);

    // Second run at the same timestamp purges 0 additional entries
    expect(await runScheduledFeedbackCleanup(env, { now: new Date(nowMs) })).toBe(0);
  });
});
