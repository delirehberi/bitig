import type { Project, T3TaskRunLiveResponse, Task } from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: live run status and archiving", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  it("checks live T3 thread status without auto-transitioning task status, and supports comment follow-ups, respond, and stop", async () => {
    await connectT3Host();

    const projRes = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    });
    const project = await projRes.json<Project>();

    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        t3ProjectId: "t3-proj-bitig",
        t3ProjectTitle: "Bitig Workspace",
      }),
    });

    const taskRes = await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, title: "Live sync task" }),
    });
    const task = await taskRes.json<Task>();

    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    // Simulate pending user-input question in T3
    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.pendingRequestIds = ["req-42"];
    mockState.pendingQuestions = [
      {
        id: "q-scope",
        header: "Scope",
        question: "Should we include migration?",
        options: [{ label: "Yes" }, { label: "No" }],
      },
    ];

    const liveWaitingRes = await request(`/api/tasks/${task.id}/t3-run`);
    expect(liveWaitingRes.status).toBe(200);
    const liveWaiting = await liveWaitingRes.json<T3TaskRunLiveResponse>();
    expect(liveWaiting.run?.state).toBe("waiting_for_approval");
    expect(liveWaiting.pendingRequestId).toBe("req-42");
    expect(liveWaiting.pendingQuestions).toHaveLength(1);
    expect(liveWaiting.pendingQuestions[0]?.question).toBe("Should we include migration?");
    expect(liveWaiting.task?.needsHuman).toBe("Scope: Should we include migration?");
    const taskWhileWaiting = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskWhileWaiting.needsHuman).toBe("Scope: Should we include migration?");

    // Answer the pending question from Bitig
    const respondRes = await request(`/api/tasks/${task.id}/t3-run/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId: "req-42",
        answers: { "q-scope": "Yes" },
      }),
    });
    expect(respondRes.status).toBe(200);
    const afterRespond = await respondRes.json<T3TaskRunLiveResponse>();
    expect(afterRespond.run?.state).toBe("working");
    expect(afterRespond.task?.needsHuman).toBeUndefined();
    const taskAfterRespond = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterRespond.needsHuman).toBeUndefined();

    // A person's comment is forwarded to the T3 thread as a follow-up
    const sendCallsBefore = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length;
    const commentRes = await request(`/api/tasks/${task.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Please also update docs/security.md" }),
    });
    expect(commentRes.status).toBe(201);
    const sendCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_send");
    expect(sendCalls).toHaveLength(sendCallsBefore + 1);
    expect(sendCalls.at(-1)?.arguments).toMatchObject({
      threadId: "thread-abc-123",
      message: expect.stringContaining("Please also update docs/security.md") as unknown,
    });

    // The old follow-up endpoint is gone
    const msgRes = await request(`/api/tasks/${task.id}/t3-run/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    expect(msgRes.status).toBe(404);

    // Simulate thread finished in T3: live check updates agent_runs.state to "finished"
    // but NEVER auto-transitions the Bitig task to "done"
    mockState.threadStatus = "idle";
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    mockState.recentRunStatus = "completed";

    const liveFinishedRes = await request(`/api/tasks/${task.id}/t3-run`);
    const liveFinished = await liveFinishedRes.json<T3TaskRunLiveResponse>();
    expect(liveFinished.run?.state).toBe("finished");

    const taskAfterFinished = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterFinished.status).toBe("in_progress");

    // Stop the thread
    const stopRes = await request(`/api/tasks/${task.id}/t3-run/stop`, {
      method: "POST",
    });
    expect(stopRes.status).toBe(200);
    const afterStop = await stopRes.json<T3TaskRunLiveResponse>();
    expect(afterStop.run?.state).toBe("stopped");
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_interrupt")).toBe(true);

    // Simulate T3 host offline
    mockState.failMcpConnection = true;
    const offlineRes = await request(`/api/tasks/${task.id}/t3-run`);
    const offline = await offlineRes.json<T3TaskRunLiveResponse>();
    expect(offline.run?.state).toBe("offline");
  });

  it("stores T3-reported elapsed time on finished runs and leaves it absent while the run is active (#BIT-163)", async () => {
    await connectT3Host();

    const projRes = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    });
    const project = await projRes.json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    const launchTask = async (title: string): Promise<Task> => {
      const created = await (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title }),
        })
      ).json<Task>();
      await request(`/api/tasks/${created.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      return created;
    };
    const readLive = async (taskId: string): Promise<T3TaskRunLiveResponse> =>
      (await request(`/api/tasks/${taskId}/t3-run`)).json<T3TaskRunLiveResponse>();

    // While the run is still going, T3 has no completion timestamp to report yet.
    const timed = await launchTask("Task with reported timing");
    mockState.recentRunStatus = "running";
    const running = await readLive(timed.id);
    expect(running.run?.elapsedMs).toBeUndefined();

    // Once T3 completes the run, Bitig stores the elapsed time on agent_runs.
    mockState.threadStatus = "idle";
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    mockState.recentRunStatus = "completed";
    mockState.recentRunTiming = {
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:02:05.500Z",
    };
    const finished = await readLive(timed.id);
    expect(finished.run?.state).toBe("finished");
    expect(finished.run?.elapsedMs).toBe(125_500);

    // The stored value survives a T3 outage: the offline response is read back from agent_runs.
    mockState.failMcpConnection = true;
    const offline = await readLive(timed.id);
    expect(offline.run?.state).toBe("offline");
    expect(offline.run?.elapsedMs).toBe(125_500);
    mockState.failMcpConnection = false;
  });

  it("marks the T3 thread as settled when archiving a task, and still archives when T3 is unreachable", async () => {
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

    async function createTask(title: string): Promise<Task> {
      const res = await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title }),
      });
      return res.json<Task>();
    }
    async function patchTask(taskId: string, payload: Record<string, unknown>): Promise<Response> {
      return request(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    const organizeCalls = () => mockState.toolCalls.filter((c) => c.name === "t3_thread_organize");

    // A task without a T3 run: archiving succeeds, no T3 organize call is made
    const noRunTask = await createTask("No T3 run");
    expect((await patchTask(noRunTask.id, { status: "archived" })).status).toBe(200);
    expect(organizeCalls()).toHaveLength(0);

    // A task with a T3 run: moving to done does not settle, moving to archived settles the T3 thread
    const task = await createTask("Has T3 run");
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect((await patchTask(task.id, { status: "done" })).status).toBe(200);
    expect(organizeCalls()).toHaveLength(0);

    const archiveRes = await patchTask(task.id, { status: "archived" });
    expect(archiveRes.status).toBe(200);
    const archivedTask = await archiveRes.json<Task>();
    expect(archivedTask.status).toBe("archived");
    expect(organizeCalls()).toHaveLength(1);
    expect(organizeCalls().at(-1)?.arguments).toEqual({
      action: "settle",
      threadId: "thread-abc-123",
    });
    const storedRun = await env.DB.prepare("SELECT state FROM agent_runs WHERE task_id = ?")
      .bind(task.id)
      .first<{ state: string }>();
    expect(storedRun?.state).toBe("finished");

    // Editing an already-archived task (even with status: "archived" in payload) does not re-settle
    expect((await patchTask(task.id, { title: "Renamed while archived", status: "archived" })).status).toBe(200);
    expect(organizeCalls()).toHaveLength(1);

    // T3 failure: archiving still succeeds in Bitig
    const failingTask = await createTask("T3 fails on archive");
    await request(`/api/tasks/${failingTask.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    mockState.failMcpConnection = true;
    const failedArchiveRes = await patchTask(failingTask.id, { status: "archived" });
    expect(failedArchiveRes.status).toBe(200);
    expect((await failedArchiveRes.json<Task>()).status).toBe("archived");
  });
});
