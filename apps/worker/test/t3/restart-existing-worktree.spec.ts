import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { AgentRun, Project, Task, T3RunsLiveResponse } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

const WORKTREE = "/tmp/worktrees/bit-422-child";
const BRANCH = "bitig/BIT-2";
const HEAD = "a".repeat(40);

describe("T3 restart in existing worktree (#BIT-422)", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  async function mappedProject(): Promise<Project> {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "bitig" }),
    });
    return project;
  }

  async function createApprovedTask(projectId: string, title: string): Promise<Task> {
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, title }),
      })
    ).json<Task>();
    await env.DB.prepare("UPDATE tasks SET pending_approval = 0 WHERE id = ?").bind(task.id).run();
    return task;
  }

  async function launchWorktree(taskId: string): Promise<AgentRun> {
    mockState.launchThreadId = `thread-${taskId.slice(0, 8)}`;
    const res = await request(`/api/tasks/${taskId}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(res.status).toBe(201);
    return (await res.json<{ run: AgentRun }>()).run;
  }

  async function reportCheckout(run: AgentRun): Promise<void> {
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    await store.updateAgentRunGitMetadata(
      run.taskId,
      run.id,
      run.threadId,
      { branch: BRANCH, headSha: HEAD, worktreePath: WORKTREE, dirty: true, changedPaths: ["src/a.ts"] },
      Date.now(),
    );
  }

  function launchArgs(): Record<string, unknown>[] {
    return mockState.toolCalls.filter((call) => call.name === "t3_thread_launch").map((call) => call.arguments);
  }

  it("restarts a failed child in its existing worktree with uncommitted edits preserved", async () => {
    const project = await mappedProject();
    const task = await createApprovedTask(project.id, "Child with dirty worktree");
    const initial = await launchWorktree(task.id);
    await reportCheckout(initial);
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    await store.updateAgentRunState(task.id, { state: "failed", now: Date.now() });

    mockState.threadStatus = "failed";
    mockState.recentRunStatus = "failed";
    mockState.activeRunId = null;
    mockState.worktreeRefs = [{ name: BRANCH, worktreePath: WORKTREE, current: true }];
    mockState.launchThreadId = "thread-restart-1";

    const restart = await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(restart.status).toBe(201);
    const body = await restart.json<{ run: AgentRun }>();
    expect(launchArgs().at(-1)?.workspaceStrategy).toEqual({
      type: "existing_worktree",
      worktreePath: WORKTREE,
    });
    expect(body.run).toMatchObject({
      threadId: "thread-restart-1",
      branch: BRANCH,
      worktreePath: WORKTREE,
      dirty: true,
      changedPaths: ["src/a.ts"],
    });
  });

  it("fresh-session replies bind the prior worktree", async () => {
    const project = await mappedProject();
    const task = await createApprovedTask(project.id, "Fresh session keeps edits");
    const initial = await launchWorktree(task.id);
    await reportCheckout(initial);
    mockState.threadStatus = "idle";
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    mockState.worktreeRefs = [{ name: BRANCH, worktreePath: WORKTREE }];
    mockState.launchThreadId = "thread-fresh-worktree";

    const fresh = await request(`/api/tasks/${task.id}/t3-run/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bitig-Actor": "emre" },
      body: JSON.stringify({ body: "Continue in the same checkout", freshSession: true }),
    });
    expect(fresh.status).toBe(201);
    expect(launchArgs().at(-1)?.workspaceStrategy).toEqual({
      type: "existing_worktree",
      worktreePath: WORKTREE,
    });
  });

  it("refuses restart when the worktree is gone but the branch remains", async () => {
    const project = await mappedProject();
    const task = await createApprovedTask(project.id, "Missing worktree");
    const initial = await launchWorktree(task.id);
    await reportCheckout(initial);
    await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).updateAgentRunState(task.id, {
      state: "failed",
      now: Date.now(),
    });
    mockState.threadStatus = "failed";
    mockState.recentRunStatus = "failed";
    mockState.activeRunId = null;
    mockState.worktreeRefs = [{ name: BRANCH, current: false }];

    const restart = await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(restart.status).toBe(400);
    const text = await restart.text();
    expect(text).toContain(WORKTREE);
    expect(text).toContain(BRANCH);
    expect(text).toMatch(/gone|recreate/i);
  });

  it("refuses relaunch when the failed thread is working again in T3", async () => {
    const project = await mappedProject();
    const task = await createApprovedTask(project.id, "Resumed thread");
    const initial = await launchWorktree(task.id);
    await reportCheckout(initial);
    await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).updateAgentRunState(task.id, {
      state: "failed",
      now: Date.now(),
    });
    mockState.threadStatus = "running";
    mockState.recentRunStatus = "running";
    mockState.activeRunId = "run-resumed";
    mockState.worktreeRefs = [{ name: BRANCH, worktreePath: WORKTREE }];

    const restart = await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(restart.status).toBe(400);
    const text = await restart.text();
    expect(text).toMatch(/earlier T3 thread is working again/i);
    expect(text).toContain(initial.threadId);
  });

  it("moves a failed run back to working when its T3 thread resumes", async () => {
    const project = await mappedProject();
    const task = await createApprovedTask(project.id, "Reconcile resumed thread");
    const initial = await launchWorktree(task.id);
    await reportCheckout(initial);
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    await store.updateAgentRunState(task.id, { state: "failed", now: Date.now() });
    await store.addAgentRunChild({
      parentTaskId: (await createApprovedTask(project.id, "Umbrella")).id,
      childTaskId: task.id,
      state: "failed",
      branch: BRANCH,
      startedAt: Date.now() - 1_000,
      finishedAt: Date.now(),
    });

    mockState.threadList = [
      {
        threadId: initial.threadId,
        status: "running",
        activeRunId: "run-live",
        pendingRequestCount: 0,
        pendingBackgroundTasks: [],
      },
    ];
    mockState.threadStatus = "running";
    mockState.recentRunStatus = "running";

    const live = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(live.runs).toEqual([expect.objectContaining({ taskId: task.id, state: "working" })]);
  });

  it("keeps recorded branch and worktree after a failed launch attempt", async () => {
    const project = await mappedProject();
    const task = await createApprovedTask(project.id, "Failed launch preserves git");
    const initial = await launchWorktree(task.id);
    await reportCheckout(initial);
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    await store.updateAgentRunState(task.id, { state: "failed", now: Date.now() });
    mockState.threadStatus = "failed";
    mockState.recentRunStatus = "failed";
    mockState.activeRunId = null;
    mockState.worktreeRefs = [{ name: BRANCH, worktreePath: WORKTREE }];
    mockState.toolErrors = { t3_thread_launch: "git worktree add failed (branch_already_exists)" };

    const restart = await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(restart.status).toBeGreaterThanOrEqual(400);
    const kept = await store.getAgentRunByTaskId(task.id);
    expect(kept).toMatchObject({ branch: BRANCH, worktreePath: WORKTREE });
  });
});
