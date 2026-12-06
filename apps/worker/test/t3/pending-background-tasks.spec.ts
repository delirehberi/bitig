import type { T3RunsLiveResponse, T3TaskRunLiveResponse, Task } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import { T3McpClient, parsePendingBackgroundTasks } from "../../src/t3/client";
import { T3_MCP_URL } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import { createMockT3Fetch } from "./helpers/mock-server";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: pending background tasks and questions", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];
  let createMappedBitigProject: T3TestContext["createMappedBitigProject"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host, createMappedBitigProject } = await createT3TestContext());
  });

  it("parses pendingBackgroundTasks, ignores pull-request-watch entries, and keeps runs working while background commands run (#BIT-280)", async () => {
    // Unit tests for parsePendingBackgroundTasks
    expect(parsePendingBackgroundTasks(undefined)).toBeUndefined();
    expect(parsePendingBackgroundTasks(null)).toBeUndefined();
    expect(parsePendingBackgroundTasks("not-an-array")).toBeUndefined();
    expect(parsePendingBackgroundTasks([])).toEqual([]);
    expect(
      parsePendingBackgroundTasks([
        {
          taskId: "pull-request-watch:github.com/delirehberi/bitig#42",
          kind: "monitor",
          description: "Watching pull request #42",
          awaited: true,
        },
        { taskId: "cmd-make-1", kind: "command", description: "make check" },
        { id: "bg-2", kind: "background_task", awaited: true },
        "cmd-raw-3",
        { taskId: "   " },
        null,
      ]),
    ).toEqual([
      { taskId: "cmd-make-1", kind: "command", description: "make check" },
      { taskId: "bg-2", kind: "background_task", awaited: true },
      { taskId: "cmd-raw-3" },
    ]);
    expect(
      parsePendingBackgroundTasks([
        { taskId: "pull-request-watch:github.com/delirehberi/bitig#42", kind: "monitor", awaited: true },
      ]),
    ).toEqual([]);

    // Worker client listThreads + readThreadLiveStatus parsing
    mockState.threadList = [
      {
        threadId: "thread-bg-list",
        projectId: "t3-proj-bitig",
        status: "completed",
        activeRunId: null,
        pendingRequestCount: 0,
        pendingBackgroundTasks: [
          { taskId: "pull-request-watch:github.com/delirehberi/bitig#7", kind: "monitor", awaited: true },
          { taskId: "cmd-make-99", kind: "command", description: "make test" },
        ],
        settled: false,
      },
      {
        threadId: "thread-no-field",
        projectId: "t3-proj-bitig",
        status: "completed",
        activeRunId: null,
        pendingRequestCount: 0,
        settled: true,
      },
    ];
    const mcpClient = new T3McpClient({
      mcpUrl: T3_MCP_URL,
      accessToken: "t3-secret-bearer-token-value",
      fetchFn: createMockT3Fetch(mockState),
    });
    const listed = await mcpClient.listThreads({ allProjects: true });
    expect(listed.find((t) => t.threadId === "thread-bg-list")?.pendingBackgroundTasks).toEqual([
      { taskId: "cmd-make-99", kind: "command", description: "make test" },
    ]);
    expect(listed.find((t) => t.threadId === "thread-no-field")?.pendingBackgroundTasks).toBeUndefined();

    const readout = await mcpClient.readThreadLiveStatus("thread-bg-list");
    expect(readout.thread?.pendingBackgroundTasks).toEqual([
      { taskId: "cmd-make-99", kind: "command", description: "make test" },
    ]);

    // End-to-end: completed thread with a running background `make` command stays `working` on /api/t3/runs and /api/tasks/:id/t3-run
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Background make command" }),
      })
    ).json<Task>();
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // T3 reports `completed` (not in T3_ACTIVE_THREAD_STATUSES) while a background `make` command is still pending.
    mockState.threadList = [];
    mockState.threadStatus = "completed";
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    mockState.pendingRequestCount = 0;
    mockState.pendingBackgroundTasks = [{ taskId: "cmd-make-1", kind: "command", description: "make check" }];

    const runsWhileBg = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runsWhileBg.runs).toEqual([
      expect.objectContaining({ taskId: task.id, threadId: "thread-abc-123", state: "working" }),
    ]);
    const taskLiveWhileBg = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(taskLiveWhileBg.run?.state).toBe("working");

    // Awaited background command: T3 reports `waiting` with pendingRequestCount: 0 -> maps to `working`, not `waiting_for_approval`.
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "waiting",
        activeRunId: null,
        pendingRequestCount: 0,
        pendingBackgroundTasks: [{ taskId: "cmd-make-1", kind: "command", awaited: true }],
        settled: false,
      },
    ];
    mockState.threadStatus = "waiting";
    const runsWhileAwaited = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runsWhileAwaited.runs).toEqual([
      expect.objectContaining({ taskId: task.id, threadId: "thread-abc-123", state: "working" }),
    ]);

    // Once only a PR-watch entry remains on a completed thread, Bitig marks the run `finished`.
    mockState.threadList = [];
    mockState.threadStatus = "completed";
    mockState.pendingBackgroundTasks = [
      { taskId: "pull-request-watch:github.com/delirehberi/bitig#42", kind: "monitor", awaited: true },
    ];
    const runsAfterBg = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runsAfterBg.runs).toEqual([
      expect.objectContaining({ taskId: task.id, threadId: "thread-abc-123", state: "finished" }),
    ]);
  });

  it("syncs T3 pending interactive questions to task.needsHuman via GET /api/t3/runs without opening the task, clears on answer or external resume, and preserves manual needsHuman (#BIT-255)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Interactive T3 question" }),
      })
    ).json<Task>();

    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // 1. Live list fields branch: T3 asks an interactive question; nobody opens the task.
    mockState.pendingRequestIds = ["req-list-1"];
    mockState.pendingQuestions = [
      {
        id: "q-env",
        header: "Deploy",
        question: "Ship to staging first?",
        options: [{ label: "Yes" }, { label: "No" }],
      },
    ];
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

    const syncedFromList = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(syncedFromList.runs).toEqual([
      expect.objectContaining({ taskId: task.id, state: "waiting_for_approval" }),
    ]);
    const taskAfterListSync = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterListSync.needsHuman).toBe("Deploy: Ship to staging first?");
    expect(taskAfterListSync.updatedBy).toBe("bitig");
    expect(await (await request(`/api/tasks/${task.id}/run-milestones`)).json()).toEqual([
      expect.objectContaining({ detail: { kind: "question", question: "Deploy: Ship to staging first?" } }),
    ]);

    // 2. Answering in Bitig resumes the run and clears task.needsHuman.
    const respondRes = await request(`/api/tasks/${task.id}/t3-run/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: "req-list-1", answers: { "q-env": "Yes" } }),
    });
    expect(respondRes.status).toBe(200);
    const respondBody = await respondRes.json<T3TaskRunLiveResponse>();
    expect(respondBody.run?.state).toBe("working");
    expect(respondBody.task?.needsHuman).toBeUndefined();
    const taskAfterRespond = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterRespond.needsHuman).toBeUndefined();

    // 3. Fallback thread-read branch (no live fields in list) also sets task.needsHuman.
    mockState.threadList = [{ threadId: "thread-abc-123", projectId: "t3-proj-bitig", status: "waiting", settled: false }];
    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.pendingRequestIds = ["req-read-2"];
    mockState.pendingQuestions = [{ id: "q-db", question: "Run database seed?" }];

    await request("/api/t3/runs");
    const taskAfterReadSync = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterReadSync.needsHuman).toBe("Run database seed?");
    expect(taskAfterReadSync.updatedBy).toBe("bitig");

    // 4. External T3 UI answer (waiting_for_approval -> working) auto-clears bitig-authored needsHuman.
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "running",
        activeRunId: "run-resumed",
        pendingRequestCount: 0,
        settled: false,
      },
    ];
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    mockState.pendingQuestions = [];

    await request("/api/t3/runs");
    const taskAfterExternalResume = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterExternalResume.needsHuman).toBeUndefined();

    // 5. Manually-authored needsHuman is NOT clobbered when a non-question approval prompt resumes.
    await request(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needsHuman: "Human note kept on resume" }),
    });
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
    await request("/api/t3/runs");
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "running",
        activeRunId: "run-resumed-2",
        pendingRequestCount: 0,
        settled: false,
      },
    ];
    await request("/api/t3/runs");
    const taskWithManualNeedsHuman = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskWithManualNeedsHuman.needsHuman).toBe("Human note kept on resume");
  });
});
