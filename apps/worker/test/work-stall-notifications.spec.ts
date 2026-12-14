import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { NotificationPageSchema, type Task, type WorkStall } from "@bitig/core";
import { D1OrganisationStore } from "@bitig/storage-d1";
import { recordNotifications } from "../src/notifications/record";
import { registerAndVerify, req, setUp } from "./helpers/multi-user";

const OPENED_AT = "2026-12-14T01:00:00.000Z";

async function setupWorkspace() {
  const alice = await registerAndVerify({
    email: "alice-stall@example.com",
    username: "alicestall",
    displayName: "Alice",
    organisationName: "Acme",
  });
  const org = alice.memberships[0]?.organisation.id;
  if (!org) throw new Error("Missing organisation");
  const bob = await registerAndVerify({
    email: "bob-stall@example.com",
    username: "bobstall",
    displayName: "Bob",
    organisationName: "Bobco",
  });
  await new D1OrganisationStore(env.DB).addMember(org, bob.profile.id, "viewer");

  const send = async <T>(path: string, bodyJson: unknown, method = "POST"): Promise<T> => {
    const response = await req(path, { method, cookie: alice.cookie, org, bodyJson });
    expect(response.ok).toBe(true);
    return response.json<T>();
  };
  const project = await send<{ id: string }>("/api/projects", { name: "Bitig", key: "BIT" });
  const task = await send<Task>("/api/tasks", { projectId: project.id, title: "Fix sync" });

  const inbox = async (cookie: string) => {
    const response = await req("/api/notifications", { cookie, org });
    expect(response.status).toBe(200);
    return NotificationPageSchema.parse(await response.json());
  };

  return { alice, bob, org, task, send, inbox };
}

function makeStall(taskId: string | null, overrides: Partial<WorkStall> = {}): WorkStall {
  return {
    id: "01940000-0000-7000-8000-00000000b001",
    subject: taskId === null ? "queue" : "task",
    subjectId: taskId ?? "01940000-0000-7000-8000-00000000f001",
    taskId,
    queueId: taskId === null ? "01940000-0000-7000-8000-00000000f001" : null,
    queueEntryId: null,
    code: taskId === null ? "queue_no_progress" : "run_silent",
    reason: "Agent has been silent for 20 minutes.",
    since: OPENED_AT,
    detectedAt: OPENED_AT,
    updatedAt: OPENED_AT,
    clearedAt: null,
    ...overrides,
  };
}

describe("work stall notifications (#BIT-457)", () => {
  beforeEach(setUp);

  it("records one work_stalled notification when a stall opens and stays quiet on refreshes and clears", async () => {
    const { bob, org, task, inbox } = await setupWorkspace();
    const opened = makeStall(task.id);

    expect(await recordNotifications(env.DB, { type: "work_stall.updated", stall: opened }, { orgId: org })).toBe(true);
    // Re-delivering the open event or refreshing the same stall does not create a second notification.
    expect(await recordNotifications(env.DB, { type: "work_stall.updated", stall: opened }, { orgId: org })).toBe(
      false,
    );
    expect(
      await recordNotifications(
        env.DB,
        { type: "work_stall.updated", stall: { ...opened, updatedAt: "2026-12-14T01:15:00.000Z" } },
        { orgId: org },
      ),
    ).toBe(false);
    expect(
      await recordNotifications(
        env.DB,
        {
          type: "work_stall.updated",
          stall: { ...opened, updatedAt: "2026-12-14T01:20:00.000Z", clearedAt: "2026-12-14T01:20:00.000Z" },
        },
        { orgId: org },
      ),
    ).toBe(false);

    const page = await inbox(bob.cookie);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      kind: "work_stalled",
      taskRef: "BIT-1",
      taskTitle: "Fix sync",
      body: "Agent has been silent for 20 minutes.",
    });
  });

  it("skips queue-only stalls without a taskId and silent tasks", async () => {
    const { bob, org, task, send, inbox } = await setupWorkspace();
    expect(
      await recordNotifications(env.DB, { type: "work_stall.updated", stall: makeStall(null) }, { orgId: org }),
    ).toBe(false);

    await send(`/api/tasks/${task.id}`, { runNotificationLevel: "silent" }, "PATCH");
    expect(
      await recordNotifications(env.DB, { type: "work_stall.updated", stall: makeStall(task.id) }, { orgId: org }),
    ).toBe(false);
    expect((await inbox(bob.cookie)).items).toEqual([]);
  });
});
