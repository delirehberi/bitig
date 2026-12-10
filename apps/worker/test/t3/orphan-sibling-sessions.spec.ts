import { formatTaskCode, type T3RunsLiveResponse, type Task } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";

const WORKTREE = "/home/dev/.t3/worktrees/bitig/bitig-BIT-391";
const TRACKED_THREAD_ID = "thread-abc-123";
const HELPER_THREAD_ID = "thread-helper-391";
const OTHER_CHECKOUT_THREAD_ID = "thread-other-checkout";

describe("T3 Code integration: orphan siblings in Active Sessions (#BIT-439)", () => {
  it("shows one primary session for the task and labels the same-worktree helper as an orphan", async () => {
    const context = await createT3TestContext();
    await context.connectT3Host();
    const project = await context.createMappedBitigProject();
    const task = await (
      await context.request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella for BIT-391" }),
      })
    ).json<Task>();
    await context.request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    const code = formatTaskCode(project.key ?? "BIT", task.number ?? 1);
    context.mockState.threadList = [
      {
        threadId: TRACKED_THREAD_ID,
        projectId: "t3-proj-bitig",
        title: `${code} Umbrella`,
        status: "running",
        worktreePath: WORKTREE,
        branch: "bitig/BIT-391",
        updatedAt: "2026-11-02T21:40:00Z",
      },
      {
        threadId: HELPER_THREAD_ID,
        projectId: "t3-proj-bitig",
        title: `${code} continue via Claude`,
        status: "running",
        worktreePath: WORKTREE,
        branch: "bitig/BIT-391",
        updatedAt: "2026-11-02T21:41:00Z",
      },
      {
        threadId: OTHER_CHECKOUT_THREAD_ID,
        projectId: "t3-proj-bitig",
        title: `${code} continue in another checkout`,
        status: "running",
        worktreePath: "/tmp/other-checkout",
        branch: "feature/other",
        updatedAt: "2026-11-02T21:42:00Z",
      },
    ];

    context.mockState.gitMetadata = { worktreePath: WORKTREE, branch: "bitig/BIT-391" };
    const body = await (await context.request("/api/t3/runs")).json<T3RunsLiveResponse>();
    const sessions = body.activeSessions ?? [];
    const primary = sessions.find((session) => session.threadId === TRACKED_THREAD_ID);
    const helper = sessions.find((session) => session.threadId === HELPER_THREAD_ID);
    const otherCheckout = sessions.find((session) => session.threadId === OTHER_CHECKOUT_THREAD_ID);

    expect(primary).toMatchObject({ taskId: task.id });
    expect(primary?.orphanOfTaskId).toBeUndefined();
    expect(helper).toMatchObject({ orphanOfTaskId: task.id });
    expect(helper?.taskId).toBeUndefined();
    expect(otherCheckout?.orphanOfTaskId).toBeUndefined();
    expect(sessions.filter((session) => session.taskId === task.id)).toHaveLength(1);
  });

  it("settles a classified orphan on its host and refuses a session that is not one", async () => {
    const context = await createT3TestContext();
    await context.connectT3Host();
    const project = await context.createMappedBitigProject();
    const task = await (
      await context.request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella for BIT-391" }),
      })
    ).json<Task>();
    await context.request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const code = formatTaskCode(project.key ?? "BIT", task.number ?? 1);
    context.mockState.threadList = [
      {
        threadId: TRACKED_THREAD_ID,
        projectId: "t3-proj-bitig",
        title: `${code} Umbrella`,
        status: "running",
        worktreePath: WORKTREE,
        updatedAt: "2026-11-02T21:40:00Z",
      },
      {
        threadId: HELPER_THREAD_ID,
        projectId: "t3-proj-bitig",
        title: `${code} continue via Claude`,
        status: "running",
        worktreePath: WORKTREE,
        updatedAt: "2026-11-02T21:41:00Z",
      },
      {
        threadId: OTHER_CHECKOUT_THREAD_ID,
        projectId: "t3-proj-bitig",
        title: `${code} continue in another checkout`,
        status: "running",
        worktreePath: "/tmp/other-checkout",
        updatedAt: "2026-11-02T21:42:00Z",
      },
    ];

    context.mockState.gitMetadata = { worktreePath: WORKTREE, branch: "bitig/BIT-391" };
    const runs = await (await context.request("/api/t3/runs")).json<T3RunsLiveResponse>();
    const helper = runs.activeSessions?.find((session) => session.threadId === HELPER_THREAD_ID);
    const hostId = helper?.hostId;
    expect(hostId).toBeDefined();

    const settled = await context.request(
      `/api/t3/orphan-sessions/${HELPER_THREAD_ID}/settle?hostId=${encodeURIComponent(hostId ?? "")}`,
      { method: "POST" },
    );
    expect(settled.status).toBe(204);
    expect(context.mockState.toolCalls).toContainEqual(
      expect.objectContaining({
        name: "t3_thread_organize",
        arguments: { action: "settle", threadId: HELPER_THREAD_ID },
      }),
    );

    const refused = await context.request(
      `/api/t3/orphan-sessions/${OTHER_CHECKOUT_THREAD_ID}/settle?hostId=${encodeURIComponent(hostId ?? "")}`,
      { method: "POST" },
    );
    expect(refused.status).toBe(404);
    const settleCalls = context.mockState.toolCalls.filter((call) => call.name === "t3_thread_organize");
    expect(settleCalls.map((call) => call.arguments)).toEqual([{ action: "settle", threadId: HELPER_THREAD_ID }]);
  });
});
