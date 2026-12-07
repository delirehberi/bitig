import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, FEEDBACK_DUPLICATE_WINDOW_MS, FEEDBACK_PURGE_RETENTION_MS } from "@bitig/core";
import { createTestRuntime } from "@bitig/core/testing";
import { D1Storage } from "./d1-storage";
import { D1FeedbackStore } from "./feedback-store";
import { setupFeedbackDatabase } from "./test-helpers/feedback-schema";

describe("D1FeedbackStore (BIT-175)", () => {
  beforeEach(setupFeedbackDatabase);

  it("creates entries, looks up by task, updates outcome, and sets taskId to null when task is deleted", async () => {
    const runtime = createTestRuntime();
    const storage = new D1Storage({ db: env.DB, deps: runtime });
    const project = await storage.createProject({ name: "Entries Project" });
    const store = new D1FeedbackStore({ db: env.DB, deps: runtime });

    const form = await store.createForm({
      projectId: project.id,
      name: "Feedback Form",
      fields: {
        email: "optional",
        name: true,
        categories: ["Bug", "Feature"],
      },
    });

    const task = await storage.saveTask({
      projectId: project.id,
      title: "Visitor bug report",
      description: "> Something broke",
      pendingApproval: true,
      labels: ["feedback"],
    });

    const longUserAgent = `Mozilla/5.0 ${"X".repeat(350)}`;
    const entry = await store.createEntry({
      taskId: task.id,
      formId: form.id,
      category: "Bug",
      submitterEmail: "visitor@example.com",
      submitterName: "Ada Lovelace",
      pageUrl: "https://example.com/pricing",
      ipHash: "ip_hash_abc",
      bodyHash: "body_hash_xyz",
      userAgent: longUserAgent,
      spamScore: 15,
    });

    expect(entry.taskId).toBe(task.id);
    expect(entry.formId).toBe(form.id);
    expect(entry.orgId).toBe(DEFAULT_ORGANISATION_ID);
    expect(entry.projectId).toBe(project.id);
    expect(entry.outcome).toBe("pending");
    expect(entry.category).toBe("Bug");
    expect(entry.submitterEmail).toBe("visitor@example.com");
    expect(entry.submitterName).toBe("Ada Lovelace");
    expect(entry.pageUrl).toBe("https://example.com/pricing");
    expect(entry.userAgent?.length).toBe(300);
    expect(entry.spamScore).toBe(15);

    expect(await store.getEntryByTaskId(task.id)).toEqual(entry);
    expect(await store.getPendingCount(form.id)).toBe(1);

    // Approve entry via setEntryOutcomeByTaskId
    runtime.testClock.advance(10_000);
    const approved = await store.setEntryOutcomeByTaskId(task.id, "approved", {
      reviewedBy: "emre",
    });
    expect(approved.outcome).toBe("approved");
    expect(approved.reviewedBy).toBe("emre");
    expect(approved.reviewedAt).toBeDefined();
    expect(await store.getPendingCount(form.id)).toBe(0);

    // Deleting the task nulls out task_id on the entry without deleting the entry
    await storage.deleteTask(task.id);
    const afterTaskDelete = await store.getEntry(entry.id);
    expect(afterTaskDelete).not.toBeNull();
    expect(afterTaskDelete?.taskId).toBeNull();
    expect(afterTaskDelete?.outcome).toBe("approved");
    expect(await store.getEntryByTaskId(task.id)).toBeNull();
  });

  it("computes pending counts per form, detects duplicates within 24h, and purges rejected/spam entries older than 30 days", async () => {
    const runtime = createTestRuntime();
    const storage = new D1Storage({ db: env.DB, deps: runtime });
    const project = await storage.createProject({ name: "Abuse & Purge Project" });
    const store = new D1FeedbackStore({ db: env.DB, deps: runtime });

    const form = await store.createForm({
      projectId: project.id,
      name: "Public Form",
    });

    const e1 = await store.createEntry({
      formId: form.id,
      outcome: "pending",
      ipHash: "ip-1",
      bodyHash: "body-1",
    });
    const e2 = await store.createEntry({
      formId: form.id,
      outcome: "rejected",
      ipHash: "ip-2",
      bodyHash: "body-2",
    });
    const e3 = await store.createEntry({
      formId: form.id,
      outcome: "spam",
      ipHash: "ip-3",
      bodyHash: "body-3",
      spamScore: 120,
    });

    expect(await store.getPendingCount(form.id)).toBe(1);
    const countsMap = await store.getPendingCountsByFormIds([form.id]);
    expect(countsMap.get(form.id)).toBe(1);

    // Duplicate check within 24h
    expect(
      await store.findDuplicateEntry({
        formId: form.id,
        ipHash: "ip-1",
        bodyHash: "body-1",
      }),
    ).toEqual(e1);
    expect(
      await store.hasDuplicateEntry({
        formId: form.id,
        ipHash: "ip-1",
        bodyHash: "other-body",
      }),
    ).toBe(false);

    // Advance 24h + 1ms -> no longer a duplicate
    runtime.testClock.advance(FEEDBACK_DUPLICATE_WINDOW_MS + 1);
    expect(
      await store.findDuplicateEntry({
        formId: form.id,
        ipHash: "ip-1",
        bodyHash: "body-1",
      }),
    ).toBeNull();

    // Create a fresh rejected entry at t = +24h
    const recentRejected = await store.createEntry({
      formId: form.id,
      outcome: "rejected",
      ipHash: "ip-4",
      bodyHash: "body-4",
    });

    // Advance so e1/e2/e3 (created ~24h before recentRejected) are > 30 days old,
    // while recentRejected is < 30 days old
    runtime.testClock.advance(FEEDBACK_PURGE_RETENTION_MS - 60_000);

    const purgedCount = await store.purgeExpiredEntries();
    // Only e2 (rejected) and e3 (spam) older than 30 days should be purged;
    // e1 (pending) and recentRejected (< 30 days old) must remain.
    expect(purgedCount).toBe(2);
    expect(await store.getEntry(e2.id)).toBeNull();
    expect(await store.getEntry(e3.id)).toBeNull();
    expect(await store.getEntry(e1.id)).not.toBeNull();
    expect(await store.getEntry(recentRejected.id)).not.toBeNull();
  });

  it("cascades form and entry deletion when the project is deleted", async () => {
    const runtime = createTestRuntime();
    const storage = new D1Storage({ db: env.DB, deps: runtime });
    const project = await storage.createProject({ name: "Cascade Project" });
    const store = new D1FeedbackStore({ db: env.DB, deps: runtime });

    const form = await store.createForm({
      projectId: project.id,
      name: "Cascade Form",
    });
    const entry = await store.createEntry({
      formId: form.id,
      ipHash: "ip-c",
      bodyHash: "body-c",
    });

    await storage.deleteProject(project.id);
    expect(await store.getForm(form.id)).toBeNull();
    expect(await store.getEntry(entry.id)).toBeNull();
  });

  it("blocks and unblocks IP hashes per form", async () => {
    const runtime = createTestRuntime();
    const storage = new D1Storage({ db: env.DB, deps: runtime });
    const project = await storage.createProject({ name: "IP Block Project" });
    const store = new D1FeedbackStore({ db: env.DB, deps: runtime });

    const form = await store.createForm({
      projectId: project.id,
      name: "Block Form",
    });

    const hashA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const hashB = "FEDCBA9876543210FEDCBA9876543210FEDCBA9876543210FEDCBA9876543210";

    expect(await store.isIpHashBlocked(form.id, hashA)).toBe(false);

    const afterBlockA = await store.blockIpHash(form.id, hashA);
    expect(afterBlockA.blockedIpHashes).toEqual([hashA]);
    expect(await store.isIpHashBlocked(form.id, hashA)).toBe(true);
    expect(await store.isIpHashBlocked(form.id, hashB)).toBe(false);

    // Idempotent when blocking an already-blocked hash (case-insensitive)
    const afterBlockB = await store.blockIpHash(form.id, hashB);
    expect(afterBlockB.blockedIpHashes).toEqual([hashA, hashB.toLowerCase()]);
    const duplicateBlock = await store.blockIpHash(form.id, hashA.toUpperCase());
    expect(duplicateBlock.blockedIpHashes).toEqual([hashA, hashB.toLowerCase()]);

    // Unblock hashA
    const afterUnblockA = await store.unblockIpHash(form.id, hashA);
    expect(afterUnblockA.blockedIpHashes).toEqual([hashB.toLowerCase()]);
    expect(await store.isIpHashBlocked(form.id, hashA)).toBe(false);
    expect(await store.isIpHashBlocked(form.id, hashB)).toBe(true);

    // Unblock remaining hash clears blockedIpHashes
    const afterUnblockB = await store.unblockIpHash(form.id, hashB);
    expect(afterUnblockB.blockedIpHashes).toBeUndefined();
    expect(await store.isIpHashBlocked(form.id, hashB)).toBe(false);
  });
});
