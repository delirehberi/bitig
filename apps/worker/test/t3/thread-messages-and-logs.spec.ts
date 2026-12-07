import type {
  Project,
  ProjectT3Thread,
  ProjectT3ThreadMessagesResponse,
  ProjectT3ThreadsResponse,
  RunLogPage,
  T3HostConnectionStatus,
  T3TaskRunLiveResponse,
  Task,
} from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: thread messages, logs and stop reasons", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  it("reads project-level T3 thread messages with paging and project scoping (BIT-131)", async () => {
    await connectT3Host();
    const createProject = async (name: string, key: string): Promise<Project> =>
      (
        await request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, key }),
        })
      ).json<Project>();

    const project = await createProject("Bitig", "BIT");
    const other = await createProject("Other", "OTH");
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    mockState.launchThreadId = "thread-msg-1";
    await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Check node" }),
    });

    // Unknown project, unknown thread, or another project's thread -> 404
    expect(
      (await request("/api/t3/projects/01a14ecf-281e-7436-8c52-a524c5fabc99/threads/thread-msg-1/messages")).status,
    ).toBe(404);
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-unknown/messages`)).status).toBe(404);
    expect((await request(`/api/t3/projects/${other.id}/threads/thread-msg-1/messages`)).status).toBe(404);

    // Invalid after parameter -> 400
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-msg-1/messages?after=-1`)).status).toBe(400);
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-msg-1/messages?after=abc`)).status).toBe(400);

    // Happy path: filters out non-message and malformed items, keeps user and assistant messages, reconciles state
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "completed";
    mockState.threadItems = [
      {
        position: 0,
        type: "user_message",
        text: "Check node",
        textTruncated: false,
        status: "completed",
        updatedAt: "2026-11-03T10:00:00.000Z",
      },
      {
        position: 2,
        type: "dynamic_tool",
        text: "ignored tool call",
      },
      {
        position: -5,
        type: "assistant_message",
        text: "invalid position",
      },
      null,
      {
        position: 5,
        type: "assistant_message",
        text: "Node v22.11.0 is installed.",
        textTruncated: true,
        status: "completed",
        updatedAt: "2026-11-03T10:00:05.000Z",
      },
    ];

    const firstRes = await request(`/api/t3/projects/${project.id}/threads/thread-msg-1/messages`);
    expect(firstRes.status).toBe(200);
    const firstBody = await firstRes.json<ProjectT3ThreadMessagesResponse>();
    expect(firstBody.thread.state).toBe("finished");
    expect(firstBody.messages).toEqual([
      {
        position: 0,
        role: "user",
        text: "Check node",
        truncated: false,
        status: "completed",
        updatedAt: "2026-11-03T10:00:00.000Z",
      },
      {
        position: 5,
        role: "assistant",
        text: "Node v22.11.0 is installed.",
        truncated: true,
        status: "completed",
        updatedAt: "2026-11-03T10:00:05.000Z",
      },
    ]);
    expect(firstBody.nextPosition).toBe(5);
    expect(firstBody.hasMore).toBe(false);

    // Paging with ?after=0 returns only messages with position > 0
    const afterRes = await request(`/api/t3/projects/${project.id}/threads/thread-msg-1/messages?after=0`);
    expect(afterRes.status).toBe(200);
    const afterBody = await afterRes.json<ProjectT3ThreadMessagesResponse>();
    expect(afterBody.messages.map((m) => m.position)).toEqual([5]);
    const readCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_read").at(-1);
    expect(readCall?.arguments).toMatchObject({
      threadId: "thread-msg-1",
      view: "messages",
      afterPosition: 0,
      limit: 100,
      maxCharsPerItem: 20_000,
    });
  });

  it("reads conversation run logs with paging and scoping for project and project-less threads (#BIT-349)", async () => {
    await connectT3Host();
    const json = { "Content-Type": "application/json" };
    const createProject = async (name: string, key: string): Promise<Project> =>
      (
        await request("/api/projects", { method: "POST", headers: json, body: JSON.stringify({ name, key }) })
      ).json<Project>();

    const project = await createProject("Bitig", "BIT");
    const other = await createProject("Other", "OTH");
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: json,
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    mockState.launchThreadId = "thread-log-1";
    const createdProjectThread = await (
      await request(`/api/t3/projects/${project.id}/threads`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ prompt: "Check logs" }),
      })
    ).json<ProjectT3Thread>();

    // Unknown project, unknown thread, or another project's thread -> 404
    expect(
      (await request("/api/t3/projects/01a14ecf-281e-7436-8c52-a524c5fabc99/threads/thread-log-1/run-log")).status,
    ).toBe(404);
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-unknown/run-log`)).status).toBe(404);
    expect((await request(`/api/t3/projects/${other.id}/threads/thread-log-1/run-log`)).status).toBe(404);

    // Invalid after parameter -> 400
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-log-1/run-log?after=-1`)).status).toBe(400);
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-log-1/run-log?after=abc`)).status).toBe(400);

    mockState.threadItems = [
      { position: 0, type: "user_message", text: "Check logs", updatedAt: "2026-11-03T10:00:00.000Z" },
      { position: 1, type: "command_execution", text: "pnpm test", updatedAt: "2026-11-03T10:00:02.000Z" },
      { position: 2, type: "assistant_message", text: "All green.", updatedAt: "2026-11-03T10:00:05.000Z" },
    ];

    const firstRes = await request(`/api/t3/projects/${project.id}/threads/thread-log-1/run-log`);
    expect(firstRes.status).toBe(200);
    const firstBody = await firstRes.json<RunLogPage>();
    expect(firstBody).toEqual({
      runId: createdProjectThread.id,
      entries: [
        { position: 0, kind: "user", label: "You", text: "Check logs", at: "2026-11-03T10:00:00.000Z" },
        { position: 1, kind: "command", label: "Ran command", text: "pnpm test", at: "2026-11-03T10:00:02.000Z" },
        { position: 2, kind: "assistant", label: "Agent", text: "All green.", at: "2026-11-03T10:00:05.000Z" },
      ],
      nextPosition: 2,
      hasMore: false,
    });

    const afterRes = await request(`/api/t3/projects/${project.id}/threads/thread-log-1/run-log?after=1`);
    expect(afterRes.status).toBe(200);
    const afterBody = await afterRes.json<RunLogPage>();
    expect(afterBody.entries.map((entry) => entry.position)).toEqual([2]);
    const readCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_read").at(-1);
    expect(readCall?.arguments).toMatchObject({
      threadId: "thread-log-1",
      view: "activity",
      afterPosition: 1,
    });

    // Global (project-less) conversation run log
    const [host] = (await (await request("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>()).hosts;
    if (!host) throw new Error("Expected a connected host");
    await request("/api/t3/ideas-workspace", {
      method: "PUT",
      headers: json,
      body: JSON.stringify({ hostId: host.id, t3ProjectId: "t3-ideas", t3ProjectTitle: "bitig-ideas" }),
    });
    mockState.launchThreadId = "thread-idea-log-1";
    const idea = await (
      await request("/api/t3/threads", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ prompt: "Brainstorm" }),
      })
    ).json<ProjectT3Thread>();

    const ideaRes = await request("/api/t3/threads/thread-idea-log-1/run-log");
    expect(ideaRes.status).toBe(200);
    const ideaBody = await ideaRes.json<RunLogPage>();
    expect(ideaBody.runId).toBe(idea.id);
    expect(ideaBody.entries.map((entry) => entry.position)).toEqual([0, 1, 2]);
  });

  it("surfaces stopReason from T3 activity error and system_notice items when a task run or project thread fails (#BIT-132)", async () => {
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
      body: JSON.stringify({
        t3ProjectId: "t3-proj-bitig",
        t3ProjectTitle: "Bitig Workspace",
      }),
    });

    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Implement BIT-132" }),
      })
    ).json<Task>();
    mockState.launchThreadId = "thread-fail-task";
    const startTaskRes = await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(startTaskRes.status).toBe(201);

    mockState.launchThreadId = "thread-fail-proj";
    const startProjRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Run check" }),
    });
    expect(startProjRes.status).toBe(201);

    // Simulate Claude 5-hour usage limit failure on the latest turn
    mockState.threadStatus = "failed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "failed";
    mockState.threadItems = [
      {
        position: 0,
        type: "user_message",
        text: "Run check",
      },
      {
        position: 1,
        type: "system_notice",
        title: "Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h 29m.",
      },
      {
        position: 2,
        type: "error",
        title: "Usage limit reached",
        text: "Claude API rate limit reached. Try again later.",
      },
    ];
    mockState.threadList = [
      {
        threadId: "thread-fail-proj",
        projectId: "t3-proj-bitig",
        status: "failed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
    ];

    const expectedReason =
      "Usage limit reached: Claude API rate limit reached. Try again later. \u2014 Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h 29m.";

    const taskLiveRes = await request(`/api/tasks/${task.id}/t3-run`);
    expect(taskLiveRes.status).toBe(200);
    const taskLiveBody = await taskLiveRes.json<T3TaskRunLiveResponse>();
    expect(taskLiveBody.run?.state).toBe("failed");
    expect(taskLiveBody.stopReason).toBe(expectedReason);

    const listProjRes = await request(`/api/t3/projects/${project.id}/threads`);
    expect(listProjRes.status).toBe(200);
    const listProjBody = await listProjRes.json<ProjectT3ThreadsResponse>();
    expect(listProjBody.threads[0]?.state).toBe("failed");
    expect(listProjBody.threads[0]?.stopReason).toBe(expectedReason);

    const msgProjRes = await request(`/api/t3/projects/${project.id}/threads/thread-fail-proj/messages`);
    expect(msgProjRes.status).toBe(200);
    const msgProjBody = await msgProjRes.json<ProjectT3ThreadMessagesResponse>();
    expect(msgProjBody.thread.state).toBe("failed");
    expect(msgProjBody.thread.stopReason).toBe(expectedReason);
    expect(msgProjBody.stopReason).toBe(expectedReason);
  });
});
