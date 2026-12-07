import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { NotificationPageSchema, type AgentRun, type NotificationPage, type Task } from "@bitig/core";
import { D1OrganisationStore } from "@bitig/storage-d1";
import { runScheduledNotificationCleanup } from "../src/notifications/cleanup";
import { recordNotifications } from "../src/notifications/record";
import { registerAndVerify, req, setUp } from "./helpers/multi-user";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

async function workspace() {
  const alice = await registerAndVerify({
    email: "alice@example.com",
    username: "alice",
    displayName: "Alice",
    organisationName: "Acme",
  });
  const bob = await registerAndVerify({
    email: "bob@example.com",
    username: "bob",
    displayName: "Bob",
    organisationName: "Bobco",
  });
  const organisation = alice.memberships[0]?.organisation;
  if (!organisation) throw new Error("Missing organisation");
  const org = organisation.id;
  await new D1OrganisationStore(env.DB).addMember(org, bob.profile.id, "viewer");

  const send = async <T>(path: string, bodyJson: unknown, method = "POST"): Promise<T> => {
    const response = await req(path, { method, cookie: alice.cookie, org, bodyJson });
    expect(response.ok).toBe(true);
    return response.json<T>();
  };
  const project = await send<{ id: string }>("/api/projects", { name: "Bitig", key: "BIT" });
  const task = await send<Task>("/api/tasks", { projectId: project.id, title: "Ship it" });

  async function inbox(cookie: string): Promise<NotificationPage> {
    const response = await req("/api/notifications", { cookie, org });
    expect(response.status).toBe(200);
    return NotificationPageSchema.parse(await response.json());
  }
  const kinds = async (cookie: string) => (await inbox(cookie)).items.map((item) => item.kind);

  return { alice, bob, org, project, task, send, inbox, kinds };
}

describe("notification center", () => {
  beforeEach(setUp);

  it("notifies other members of a person's comment, with the task it belongs to", async () => {
    const { alice, bob, org, task, send, inbox } = await workspace();
    await send(`/api/tasks/${task.id}/comments`, { body: "Please look" });
    const progress = {
      id: task.id,
      taskId: task.id,
      body: "Working on it",
      authorType: "agent",
      createdAt: task.createdAt,
    } as const;
    expect(await recordNotifications(env.DB, { type: "comment.created", comment: progress }, { orgId: org })).toBe(
      false,
    );

    const page = await inbox(bob.cookie);
    expect(page.unreadCount).toBe(1);
    expect(page.items[0]).toMatchObject({ kind: "comment", taskRef: "BIT-1", taskTitle: "Ship it", readAt: null });
    expect(page.items[0]?.body).toContain("Please look");
    expect((await inbox(alice.cookie)).items).toEqual([]);
  });

  it("notifies once per transition and skips the person who made the change in the web UI", async () => {
    const { alice, bob, task, send, kinds } = await workspace();
    const path = `/api/tasks/${task.id}`;
    await send(path, { needsHuman: "Which colour?" }, "PATCH");
    await send(path, { needsHuman: "Which colour exactly?" }, "PATCH");
    await send(path, { status: "done" }, "PATCH");
    await send(path, { title: "Shipped" }, "PATCH");

    expect(await kinds(bob.cookie)).toEqual(["task_completed", "needs_human"]);
    expect(await kinds(alice.cookie)).toEqual([]);
  });

  it("records nothing for a silent task", async () => {
    const { bob, task, send, kinds } = await workspace();
    await send(`/api/tasks/${task.id}`, { runNotificationLevel: "silent" }, "PATCH");
    await send(`/api/tasks/${task.id}`, { needsHuman: "Anyone?" }, "PATCH");
    expect(await kinds(bob.cookie)).toEqual([]);
  });

  it("lets a viewer mark only their own notifications read", async () => {
    const { alice, bob, org, task, send, inbox } = await workspace();
    await send(`/api/tasks/${task.id}`, { needsHuman: "First" }, "PATCH");
    await send(`/api/tasks/${task.id}`, { status: "done" }, "PATCH");
    const [first] = (await inbox(bob.cookie)).items;
    const read = (cookie: string, path: string) => req(path, { method: "POST", cookie, org });

    expect((await read(alice.cookie, `/api/notifications/${first?.id ?? ""}/read`)).status).toBe(404);
    expect((await read(bob.cookie, `/api/notifications/${first?.id ?? ""}/read`)).status).toBe(204);
    expect((await inbox(bob.cookie)).unreadCount).toBe(1);
    expect((await read(bob.cookie, "/api/notifications/read-all")).status).toBe(204);
    expect((await inbox(bob.cookie)).unreadCount).toBe(0);
  });

  it("hides an organisation's notifications from a removed member", async () => {
    const { bob, org, task, send } = await workspace();
    await send(`/api/tasks/${task.id}`, { needsHuman: "Secret" }, "PATCH");
    await new D1OrganisationStore(env.DB).removeMember(org, bob.profile.id);
    expect((await req("/api/notifications", { cookie: bob.cookie, org })).status).toBe(404);
  });

  it("announces a run state once until the run leaves it", async () => {
    const { bob, org, task, kinds } = await workspace();
    const report = (state: AgentRun["state"]) =>
      recordNotifications(
        env.DB,
        {
          type: "agent_run.updated",
          run: {
            id: task.id,
            taskId: task.id,
            t3ProjectId: "t3",
            threadId: "thread",
            state,
            startedAt: task.createdAt,
            updatedAt: task.createdAt,
          },
        },
        { orgId: org },
      );

    expect(await report("finished")).toBe(true);
    expect(await report("finished")).toBe(false);
    expect(await report("working")).toBe(false);
    expect(await report("finished")).toBe(true);
    expect(await kinds(bob.cookie)).toEqual(["run_finished", "run_finished"]);
  });

  it("deletes notifications older than the retention period", async () => {
    const { bob, task, send, kinds } = await workspace();
    await send(`/api/tasks/${task.id}`, { needsHuman: "Old" }, "PATCH");

    await runScheduledNotificationCleanup(env, new Date(Date.now() + 89 * MS_PER_DAY));
    expect(await kinds(bob.cookie)).toEqual(["needs_human"]);
    await runScheduledNotificationCleanup(env, new Date(Date.now() + 91 * MS_PER_DAY));
    expect(await kinds(bob.cookie)).toEqual([]);
  });
});
