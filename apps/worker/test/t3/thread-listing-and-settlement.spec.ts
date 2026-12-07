import { defaultIdGenerator } from "@bitig/core";
import type { Project, T3RunsLiveResponse, Task } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import { T3McpClient } from "../../src/t3/client";
import { T3_MCP_URL } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import { createMockT3Fetch } from "./helpers/mock-server";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: thread listing and project thread settlement", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];
  let createMappedBitigProject: T3TestContext["createMappedBitigProject"];
  let setupProjectSettlement: T3TestContext["setupProjectSettlement"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host, createMappedBitigProject, setupProjectSettlement } =
      await createT3TestContext());
  });

  it("lists active threads by status, so a quiet active thread beyond the newest page stays visible (BIT-218)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    // More finished threads than the host page holds; the quiet running thread is listed last.
    const finishedThreadCount = 250;
    mockState.threadList = [
      ...Array.from({ length: finishedThreadCount }, (_, index) => ({
        threadId: `thread-done-${String(index)}`,
        projectId: "t3-proj-bitig",
        status: "completed",
        settled: true,
        updatedAt: `2026-11-02T22:${String(index % 60).padStart(2, "0")}:00Z`,
      })),
      {
        threadId: "thread-quiet",
        projectId: "t3-proj-bitig",
        title: "Quiet long run",
        status: "running",
        activeRunId: "run-quiet",
        pendingRequestCount: 0,
        settled: false,
        updatedAt: "2026-11-01T08:00:00Z",
      },
    ];

    const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(mockState.toolCalls.findLast((c) => c.name === "t3_thread_list")?.arguments).toMatchObject({
      statuses: ["running", "starting", "preparing", "queued", "waiting"],
    });
    expect(body.hostErrors).toEqual([]);
    expect(body.activeSessions).toEqual([
      expect.objectContaining({
        threadId: "thread-quiet",
        projectId: project.id,
        title: "Quiet long run",
        state: "working",
      }),
    ]);
  });

  it("shows a waiting thread as waiting for approval, from the list and from a thread read (BIT-218)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Waiting on a person" }),
      })
    ).json<Task>();
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // The list carries all live fields: the waiting state comes straight from the list without reading the thread
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        title: "BIT-1 Waiting on a person",
        status: "waiting",
        activeRunId: null,
        latestRunId: "run-7",
        pendingRequestCount: 1,
        pendingBackgroundTasks: [],
        settled: false,
        updatedAt: "2026-11-02T21:40:00Z",
      },
    ];
    mockState.toolCalls = [];
    const fromList = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(
      mockState.toolCalls.some((c) => c.name === "t3_thread_read" && c.arguments.threadId === "thread-abc-123"),
    ).toBe(false);
    expect(fromList.runs).toEqual([
      expect.objectContaining({ taskId: task.id, threadId: "thread-abc-123", state: "waiting_for_approval" }),
    ]);
    expect(fromList.activeSessions).toEqual([
      expect.objectContaining({ threadId: "thread-abc-123", taskId: task.id, state: "waiting_for_approval" }),
    ]);

    // Without pendingBackgroundTasks in the list, the tracked run's thread is read instead of trusted (#BIT-280)
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "waiting",
        activeRunId: null,
        pendingRequestCount: 1,
        settled: false,
      },
    ];
    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.toolCalls = [];
    const fromRead = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(
      mockState.toolCalls.some((c) => c.name === "t3_thread_read" && c.arguments.threadId === "thread-abc-123"),
    ).toBe(true);
    expect(fromRead.runs).toEqual([expect.objectContaining({ taskId: task.id, state: "waiting_for_approval" })]);
    mockState.pendingRequestCount = 0;
  });

  it.each([
    {
      name: "fails a completed turn that ends on the provider's NOT_FOUND message after doing work (BIT-336)",
      runs: 1,
      items: [
        { position: 0, type: "user_message", text: "Start the task" },
        { position: 1, type: "dynamic_tool", text: "Read a file" },
        { position: 2, type: "assistant_message", text: "Requested entity was not found." },
        { position: 3, type: "checkpoint", text: "[]" },
      ],
      expected: { status: "failed", stopReason: "Requested entity was not found.", failedOnResume: undefined },
    },
    {
      name: "reports a resumed session that fails at once with NOT_FOUND (BIT-336)",
      runs: 2,
      items: [
        { position: 0, type: "user_message", text: "retry" },
        { position: 1, type: "assistant_message", text: "Requested entity was not found." },
      ],
      expected: { status: "failed", stopReason: "Requested entity was not found.", failedOnResume: true },
    },
    {
      name: "keeps a completed turn whose reply only quotes the NOT_FOUND message (BIT-336)",
      runs: 1,
      items: [
        { position: 0, type: "user_message", text: "Start the task" },
        { position: 1, type: "assistant_message", text: 'Handled "Requested entity was not found." and added tests.' },
      ],
      expected: { status: "completed", stopReason: undefined, failedOnResume: undefined },
    },
  ])("$name", async ({ runs, items, expected }) => {
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.pendingRequestCount = 0;
    mockState.threadItems = items;
    mockState.earlierRunCount = runs - 1;
    const mcpClient = new T3McpClient({
      mcpUrl: T3_MCP_URL,
      accessToken: "t3-secret-bearer-token-value",
      fetchFn: createMockT3Fetch(mockState),
    });

    const readout = await mcpClient.readThreadLiveStatus("thread-abc-123");

    expect({
      status: readout.thread?.status,
      stopReason: readout.stopReason,
      failedOnResume: readout.failedOnResume,
    }).toEqual(expected);
  });

  it.each(["running", "waiting", "idle"])("settles a %s project thread using live state (BIT-142)", async (status) => {
    const { project, store } = await setupProjectSettlement();
    mockState.threadStatus = status;
    mockState.recentRunStatus = status === "idle" ? "completed" : "running";
    mockState.pendingRequestCount = status === "waiting" ? 1 : 0;
    const response = await request(`/api/t3/projects/${project.id}/threads/settle-thread/settle`, { method: "POST" });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    const actions = mockState.toolCalls.filter(
      (call) => call.name === "t3_thread_interrupt" || call.name === "t3_thread_organize",
    );
    expect(actions).toEqual([
      ...(status === "idle"
        ? []
        : [{ name: "t3_thread_interrupt", arguments: { threadId: "settle-thread", stop: true } }]),
      { name: "t3_thread_organize", arguments: { action: "settle", threadId: "settle-thread" } },
    ]);
    expect(await store.getProjectThread(project.id, "settle-thread")).toBeUndefined();
    const listed = await request(`/api/t3/projects/${project.id}/threads`);
    expect(await listed.json()).toEqual({ threads: [] });
  });

  it("rejects missing and other-project threads before contacting T3 (BIT-142)", async () => {
    const { project, store } = await setupProjectSettlement();
    const otherResponse = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Other", key: "OTH" }),
    });
    const other = await otherResponse.json<Project>();
    mockState.toolCalls = [];
    for (const [projectId, threadId] of [
      [project.id, "missing"],
      [other.id, "settle-thread"],
      [defaultIdGenerator(), "settle-thread"],
    ] as const) {
      const response = await request(`/api/t3/projects/${projectId}/threads/${threadId}/settle`, { method: "POST" });
      expect(response.status).toBe(404);
    }
    expect(mockState.toolCalls).toEqual([]);
    expect(await store.getProjectThread(project.id, "settle-thread")).toBeDefined();
  });

  it.each(["Thread is not running", "No active run"])(
    "settles after a benign interruption race: %s",
    async (message) => {
      const { project } = await setupProjectSettlement();
      mockState.toolErrors = { t3_thread_interrupt: message };
      expect(
        (await request(`/api/t3/projects/${project.id}/threads/settle-thread/settle`, { method: "POST" })).status,
      ).toBe(204);
      expect(mockState.toolCalls.some((call) => call.name === "t3_thread_organize")).toBe(true);
    },
  );

  it.each(["t3_thread_read", "t3_thread_interrupt", "t3_thread_organize"])(
    "preserves the project thread when %s fails",
    async (toolName) => {
      const { project, store } = await setupProjectSettlement();
      mockState.toolErrors = { [toolName]: "Permission denied" };
      const response = await request(`/api/t3/projects/${project.id}/threads/settle-thread/settle`, { method: "POST" });
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ error: "tool_error", message: "Permission denied" });
      expect(await store.getProjectThread(project.id, "settle-thread")).toBeDefined();
      if (toolName !== "t3_thread_organize") {
        expect(mockState.toolCalls.some((call) => call.name === "t3_thread_organize")).toBe(false);
      }
    },
  );
});
