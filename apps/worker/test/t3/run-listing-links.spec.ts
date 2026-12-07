import type { Project, T3RunsLiveResponse, Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { T3_ORIGIN } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: live run listing and web links", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];
  let createMappedBitigProject: T3TestContext["createMappedBitigProject"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host, createMappedBitigProject } = await createT3TestContext());
  });

  it("lists and reconciles live T3 runs and active project sessions via GET /api/t3/runs (BIT-126)", async () => {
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
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Active session view" }),
      })
    ).json<Task>();

    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // t3_thread_list returns the Bitig task thread as waiting on a pending request, plus a standalone running thread on the same mapped T3 project
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        title: "BIT-1 Active session view",
        link: `<${T3_ORIGIN}/threads/thread-abc-123>`,
        status: "waiting",
        pendingRequestCount: 1,
        model: "claude-opus-4-7",
        providerInstanceId: "prov-claude",
        settled: false,
        updatedAt: "2026-11-02T21:40:00Z",
      },
      {
        threadId: "thread-standalone-99",
        projectId: "t3-proj-bitig",
        title: "Ad-hoc refactor in T3",
        link: `${T3_ORIGIN}/threads/thread-standalone-99`,
        status: "running",
        model: "gpt-6-sol",
        providerInstanceId: "prov-codex",
        settled: false,
        updatedAt: "2026-11-02T21:45:00Z",
      },
      {
        threadId: "thread-settled-0",
        projectId: "t3-proj-bitig",
        title: "Finished thread",
        status: "completed",
        settled: true,
        updatedAt: "2026-11-02T20:00:00Z",
      },
    ];

    const runsRes = await request("/api/t3/runs");
    expect(runsRes.status).toBe(200);
    const body = await runsRes.json<T3RunsLiveResponse>();
    expect(body.runs).toHaveLength(1);
    expect(body.runs[0]).toMatchObject({
      taskId: task.id,
      threadId: "thread-abc-123",
      state: "waiting_for_approval",
    });

    expect(body.activeSessions).toHaveLength(2);
    expect(body.activeSessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          projectId: project.id,
          t3ProjectId: "t3-proj-bitig",
          threadId: "thread-abc-123",
          taskId: task.id,
          state: "waiting_for_approval",
          model: "claude-opus-4-7",
        }),
        expect.objectContaining({
          projectId: project.id,
          t3ProjectId: "t3-proj-bitig",
          threadId: "thread-standalone-99",
          title: "Ad-hoc refactor in T3",
          state: "working",
          model: "gpt-6-sol",
        }),
      ]),
    );
  });

  it("keeps a run's https web link when T3 lists the thread with a t3-thread:// link (BIT-219)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Keep web link" }),
      })
    ).json<Task>();

    mockState.launchThreadId = "thread-link-1";
    mockState.launchEnvironmentId = "env-1";
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // t3_thread_list returns non-web `t3-thread://` links; the launch link must survive every poll.
    mockState.threadList = [
      {
        threadId: "thread-link-1",
        projectId: "t3-proj-bitig",
        title: "Keep web link",
        link: "<t3-thread://v2/thread-link-1>",
        status: "running",
        activeRunId: "run-link-1",
        pendingRequestCount: 0,
        pendingBackgroundTasks: [],
        model: "claude-opus-4-7",
        providerInstanceId: "prov-claude",
        settled: false,
        updatedAt: "2026-11-19T20:00:00Z",
      },
    ];

    const expectedLink = `${T3_ORIGIN}/env-1/thread-link-1`;
    for (let poll = 0; poll < 2; poll += 1) {
      const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
      expect(body.runs).toEqual([
        expect.objectContaining({ taskId: task.id, threadId: "thread-link-1", link: expectedLink }),
      ]);
    }
  });

  it("repairs a run link an earlier poll replaced with t3-thread:// from the host's web-link template (BIT-215)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const createTask = async (title: string) =>
      (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title }),
        })
      ).json<Task>();
    const healthy = await createTask("Healthy link");
    const broken = await createTask("Broken link");
    mockState.launchThreadIds = ["thread-healthy", "thread-broken"];
    mockState.launchEnvironmentId = "env-1";
    for (const task of [healthy, broken]) {
      await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
      });
    }
    // Data written before the fix: the stored link is already the non-web list link.
    await env.DB.prepare("UPDATE agent_runs SET link = ? WHERE task_id = ?")
      .bind("<t3-thread://v2/env-1/thread-broken>", broken.id)
      .run();
    mockState.threadList = ["thread-healthy", "thread-broken"].map((threadId) => ({
      threadId,
      projectId: "t3-proj-bitig",
      link: `<t3-thread://v2/env-1/${threadId}>`,
      status: "running",
      activeRunId: `run-${threadId}`,
      pendingRequestCount: 0,
      pendingBackgroundTasks: [],
      settled: false,
    }));

    const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(body.runs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ taskId: broken.id, link: `${T3_ORIGIN}/env-1/thread-broken` }),
        expect.objectContaining({ taskId: healthy.id, link: `${T3_ORIGIN}/env-1/thread-healthy` }),
      ]),
    );
    expect((await new T3D1Store(env.DB).getAgentRunByTaskId(broken.id))?.link).toBe(`${T3_ORIGIN}/env-1/thread-broken`);
  });

  it("derives an untracked thread's web link from a launch link on the same host and keeps listed http(s) links (BIT-219)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Template source" }),
      })
    ).json<Task>();
    // A tracked launch on the host supplies the `<origin>/<environmentId>` template for untracked threads.
    mockState.launchThreadId = "thread-tracked-0";
    mockState.launchEnvironmentId = "env-1";
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });
    mockState.threadList = [
      {
        threadId: "thread-free-2",
        projectId: "t3-proj-bitig",
        title: "Untracked session",
        link: "t3-thread://v2/thread-free-2",
        status: "running",
        activeRunId: "run-free-2",
        pendingRequestCount: 0,
        settled: false,
      },
      {
        threadId: "thread-free-3",
        projectId: "t3-proj-bitig",
        title: "Untracked with web link",
        link: "https://t3.example.test/env-1/thread-free-3",
        status: "running",
        activeRunId: "run-free-3",
        pendingRequestCount: 0,
        settled: false,
      },
    ];

    const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(body.activeSessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ threadId: "thread-free-2", link: `${T3_ORIGIN}/env-1/thread-free-2` }),
        expect.objectContaining({ threadId: "thread-free-3", link: "https://t3.example.test/env-1/thread-free-3" }),
      ]),
    );
  });

  it("leaves an untracked thread without a link when no launch link on its host shows the web-link form (BIT-219)", async () => {
    await connectT3Host();
    await createMappedBitigProject();
    mockState.threadList = [
      {
        threadId: "thread-free-4",
        projectId: "t3-proj-bitig",
        title: "Untracked, no template",
        link: "t3-thread://v2/thread-free-4",
        status: "running",
        activeRunId: "run-free-4",
        pendingRequestCount: 0,
        settled: false,
      },
    ];

    const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    const session = body.activeSessions?.find((candidate) => candidate.threadId === "thread-free-4");
    expect(session).toBeDefined();
    expect(session).not.toHaveProperty("link");
  });
});
