import type { AgentRun, Project, T3TaskRunLiveResponse, Task } from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: comment forwarding and replies", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  it("forwards only people's comments on reachable runs to T3, and keeps the comment when T3 fails", async () => {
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
    async function postComment(taskId: string, payload: Record<string, unknown>): Promise<Response> {
      return request(`/api/tasks/${taskId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    const sendCount = (): number => mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length;

    // A task without a T3 run: the comment is stored, nothing is sent
    const noRunTask = await createTask("No run");
    expect((await postComment(noRunTask.id, { body: "Any update?" })).status).toBe(201);
    expect(sendCount()).toBe(0);

    const task = await createTask("Has run");
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    // Agent comments never wake the agent
    expect((await postComment(task.id, { body: "Progress note", authorType: "agent", author: "claude" })).status).toBe(
      201,
    );
    expect(sendCount()).toBe(0);

    // A person's comment on a finished run is sent with the task code and author, and the run resumes
    mockState.threadStatus = "idle";
    mockState.recentRunStatus = "completed";
    const finished = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(finished.run?.state).toBe("finished");
    expect((await postComment(task.id, { body: "Looks good, now add tests.", author: "emre" })).status).toBe(201);
    expect(sendCount()).toBe(1);
    const sent = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").at(-1);
    expect(sent?.arguments).toMatchObject({
      threadId: "thread-abc-123",
      message: `New comment on BIT-${String(task.number)} from emre:\n\nLooks good, now add tests.`,
    });
    const storedRun = await env.DB.prepare("SELECT state FROM agent_runs WHERE task_id = ?")
      .bind(task.id)
      .first<{ state: string }>();
    expect(storedRun?.state).toBe("working");

    // T3 failure: the comment is still created, queued in D1, and dispatched once T3 reconnects (#BIT-161)
    mockState.failMcpConnection = true;
    const failedRes = await postComment(task.id, { body: "Are you there?" });
    expect(failedRes.status).toBe(201);
    const comments = await (await request(`/api/tasks/${task.id}/comments`)).json<{ body: string }[]>();
    expect(comments.map((c) => c.body)).toContain("Are you there?");

    const queued = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(queued.run?.state).toBe("queued");
    mockState.failMcpConnection = false;
    const sendBeforeReconnect = sendCount();
    expect((await postComment(task.id, { body: "Ping after reconnect" })).status).toBe(201);
    expect(sendCount()).toBe(sendBeforeReconnect + 2);

    // Comment with attached files/images includes get_attachment instructions in forwarded T3 message and reply (BIT-170)
    const attRes = await request(`/api/tasks/${task.id}/attachments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "screenshot.png",
        mimeType: "image/png",
        data: "iVBORw0KGgo=",
      }),
    });
    expect(attRes.status).toBe(201);
    const uploadedAtt = await attRes.json<{ id: string; name: string }>();

    const commentWithImage = `See screenshot:\n\n![screenshot.png](/api/attachments/${uploadedAtt.id})`;
    expect((await postComment(task.id, { body: commentWithImage, author: "emre" })).status).toBe(201);
    const forwardedWithAtt = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").at(-1);
    expect(forwardedWithAtt?.arguments.threadId).toBe("thread-abc-123");
    expect(String(forwardedWithAtt?.arguments.message)).toContain(`get_attachment({ id: "${uploadedAtt.id}" })`);

    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.pendingRequestIds = ["req-att"];
    const replyRes = await request(`/api/tasks/${task.id}/t3-run/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: `![screenshot.png](/api/attachments/${uploadedAtt.id})`,
        author: "emre",
      }),
    });
    expect(replyRes.status).toBe(201);
    const repliedWithAtt = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").at(-1);
    expect(repliedWithAtt?.arguments.threadId).toBe("thread-abc-123");
    expect(String(repliedWithAtt?.arguments.message)).toContain(`get_attachment({ id: "${uploadedAtt.id}" })`);
  });

  it("replies to a waiting thread and switches its model first, only while the thread is not mid-turn (BIT-119)", async () => {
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
        body: JSON.stringify({ projectId: project.id, title: "Switch models" }),
      })
    ).json<Task>();

    function reply(taskId: string, payload: Record<string, unknown>): Promise<Response> {
      return request(`/api/tasks/${taskId}/t3-run/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    const codexSelection = {
      providerInstanceId: "prov-codex",
      model: "gpt-6-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const listComments = async (): Promise<{ body: string; authorType: string; author?: string }[]> =>
      (await request(`/api/tasks/${task.id}/comments`)).json();

    // No run yet: the reply is refused and nothing is saved
    const noRunRes = await reply(task.id, { body: "Hello" });
    expect(noRunRes.status).toBe(400);
    expect(await listComments()).toHaveLength(0);

    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    // Mid-turn: the switch is refused with 409, T3 is not reconfigured, no comment is saved
    mockState.threadStatus = "running";
    mockState.recentRunStatus = "running";
    mockState.activeRunId = "run-1";
    const busyRes = await reply(task.id, { body: "Use Codex", modelSelection: codexSelection });
    expect(busyRes.status).toBe(409);
    expect(await busyRes.json<{ error: string; state: string }>()).toMatchObject({
      error: "thread_busy",
      state: "working",
    });
    expect(
      mockState.toolCalls.some((call) => call.name === "t3_thread_configure" && call.arguments.modelSelection),
    ).toBe(false);
    expect(mockState.toolCalls.some((call) => call.name === "t3_thread_send")).toBe(false);
    expect(await listComments()).toHaveLength(0);

    // Waiting on a person (usage limit or question): configure first, then send with a resume notice
    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.pendingRequestIds = ["req-limit"];
    const switchRes = await reply(task.id, {
      body: "Out of budget, continue on Codex.",
      author: "emre",
      modelSelection: codexSelection,
    });
    expect(switchRes.status).toBe(201);
    const switched = await switchRes.json<{
      comment: { body: string };
      switchComment?: { body: string; author?: string };
      run: AgentRun;
    }>();

    const configureIndex = mockState.toolCalls.findIndex(
      (call) => call.name === "t3_thread_configure" && call.arguments.modelSelection,
    );
    const sendIndex = mockState.toolCalls.findIndex((call) => call.name === "t3_thread_send");
    expect(configureIndex).toBeGreaterThanOrEqual(0);
    expect(sendIndex).toBeGreaterThan(configureIndex);
    expect(mockState.toolCalls[configureIndex]?.arguments).toEqual({
      threadId: "thread-abc-123",
      modelSelection: {
        instanceId: "prov-codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    });
    const sentMessage = String(mockState.toolCalls[sendIndex]?.arguments.message);
    expect(mockState.toolCalls[sendIndex]?.arguments.mode).toBe("auto");
    expect(sentMessage).toMatch(/^The thread switched to gpt-6-sol \(prov-codex, reasoningEffort: high\)\./);
    expect(sentMessage).toContain(
      `resume_from_checkpoint({ taskId: "BIT-${String(task.number)}" }) if that tool is available`,
    );
    expect(sentMessage).toContain(`otherwise call get_task({ id: "BIT-${String(task.number)}" })`);
    expect(sentMessage).toContain(
      `New comment on BIT-${String(task.number)} from emre:\n\nOut of budget, continue on Codex.`,
    );

    expect(switched.switchComment?.body).toBe(
      "Model switched from claude-opus-4-7 (prov-claude) to gpt-6-sol (prov-codex, reasoningEffort: high).",
    );
    expect(switched.switchComment?.author).toBe("bitig");
    expect(switched.run).toMatchObject({
      state: "working",
      model: "gpt-6-sol",
      providerInstanceId: "prov-codex",
      modelOptions: [{ id: "reasoningEffort", value: "high" }],
    });
    const comments = await listComments();
    expect(comments.map((c) => [c.authorType, c.body])).toEqual([
      ["agent", "Model switched from claude-opus-4-7 (prov-claude) to gpt-6-sol (prov-codex, reasoningEffort: high)."],
      ["human", "Out of budget, continue on Codex."],
    ]);
    const stored = await env.DB.prepare(
      "SELECT model, provider_instance_id, model_options FROM agent_runs WHERE task_id = ?",
    )
      .bind(task.id)
      .first<{ model: string; provider_instance_id: string; model_options: string }>();
    expect(stored).toEqual({
      model: "gpt-6-sol",
      provider_instance_id: "prov-codex",
      model_options: JSON.stringify([{ id: "reasoningEffort", value: "high" }]),
    });
    // The reply resumed the thread, so T3 no longer reports the request
    mockState.threadStatus = "running";
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    const liveRun = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(liveRun.run?.model).toBe("gpt-6-sol");

    // The switch shows in the task's activity through the comments
    const taskAfter = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfter.updatedBy).toBe("you");

    // Same model again: no switch, the reply is only sent
    mockState.threadStatus = "idle";
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    const configureCalls = (): number =>
      mockState.toolCalls.filter((call) => call.name === "t3_thread_configure" && call.arguments.modelSelection).length;
    const sameRes = await reply(task.id, { body: "One more thing", modelSelection: codexSelection });
    expect(sameRes.status).toBe(201);
    const same = await sameRes.json<{ switchComment?: unknown }>();
    expect(same.switchComment).toBeUndefined();
    expect(configureCalls()).toBe(1);
    expect(
      String(mockState.toolCalls.filter((call) => call.name === "t3_thread_send").at(-1)?.arguments.message),
    ).toMatch(/^New comment on BIT-/);

    // Finished turn: switching again is allowed
    const backRes = await reply(task.id, {
      body: "Back to Claude",
      modelSelection: { providerInstanceId: "prov-claude", model: "claude-opus-4-7" },
    });
    expect(backRes.status).toBe(201);
    expect(configureCalls()).toBe(2);
    const back = await backRes.json<{ run: AgentRun }>();
    expect(back.run.model).toBe("claude-opus-4-7");
    expect(back.run.modelOptions).toBeUndefined();

    // T3 unreachable: the reply is saved and durably queued in D1 (#BIT-161)
    mockState.failMcpConnection = true;
    const commentCount = (await listComments()).length;
    const downRes = await reply(task.id, { body: "Anyone?", modelSelection: codexSelection });
    expect(downRes.status).toBe(201);
    const downBody = await downRes.json<{ run: AgentRun }>();
    expect(downBody.run.state).toBe("queued");
    expect(await listComments()).toHaveLength(commentCount + 1);

    // Invalid input is rejected
    mockState.failMcpConnection = false;
    expect((await reply(task.id, { body: "  " })).status).toBe(400);
    expect((await reply(task.id, { body: "x", modelSelection: { model: "gpt-6-sol" } })).status).toBe(400);
  });
});
