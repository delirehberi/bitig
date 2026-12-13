import type { AgentRun, Project, ProjectT3Thread, ProjectT3ThreadMessagesResponse, Task } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import { extractDistillResult } from "../../src/t3/distill";
import claude from "./fixtures/planning/claude";
import codex from "./fixtures/planning/codex";
import { createT3TestContext, type T3TestContext } from "./helpers/context";

const JSON_HEADERS = { "Content-Type": "application/json" };
const CAPTURED_REQUESTED_AT = "2026-12-12T10:00:00.000Z";
const PLANNING_THREAD_ID = "thread-replay-plan";
const TASK_THREAD_ID = "thread-replay-task";

// Captured host CLI replies, not invented provider success messages. The fake T3 host
// replays their text; it does not exercise T3's provider adapters or contact a model.
describe("captured planning reply replay (BIT-425)", () => {
  let context: T3TestContext;
  let project: Project;
  let threadPath: string;

  beforeEach(async () => {
    context = await createT3TestContext();
    await context.connectT3Host();
    project = await context.createMappedBitigProject();
    context.mockState.launchThreadId = PLANNING_THREAD_ID;
    threadPath = `/api/t3/projects/${project.id}/threads/${PLANNING_THREAD_ID}`;
    const response = await post(`/api/t3/projects/${project.id}/threads`, {
      prompt: "Plan an offline notes app with storage and listing tasks.",
      mode: "planning",
    });
    expect(response.status).toBe(201);
  });

  function post(path: string, body: unknown, method = "POST"): Promise<Response> {
    return context.request(path, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
  }

  async function listTasks(): Promise<Task[]> {
    return (await context.request(`/api/tasks?projectId=${project.id}`)).json<Task[]>();
  }

  async function replayReply(response: string): Promise<ProjectT3Thread> {
    const distill = await post(`${threadPath}/distill`, {});
    expect(distill.status).toBe(200);
    const { distillRequestedAt } = await distill.json<ProjectT3Thread>();
    const captured = extractDistillResult(
      [{ position: 0, role: "assistant", text: response, truncated: false }],
      CAPTURED_REQUESTED_AT,
    );
    if (!captured || !distillRequestedAt) throw new Error("Expected captured reply and pending distillation");
    // Only the correlation timestamp changes; task fields and response content stay captured.
    const text = `\`\`\`json\n${JSON.stringify({ ...captured, requestedAt: distillRequestedAt })}\n\`\`\``;
    context.mockState.threadStatus = "completed";
    context.mockState.recentRunStatus = "completed";
    context.mockState.threadItems = [{ position: 0, type: "assistant_message", text, status: "completed" }];
    const messages = await context.request(`${threadPath}/messages`);
    expect(messages.status).toBe(200);
    return (await messages.json<ProjectT3ThreadMessagesResponse>()).thread;
  }

  it.each([claude, codex])("$provider: creates pending drafts with captured relationships", async (fixture) => {
    expect(await listTasks()).toEqual([]);
    const launch = context.mockState.toolCalls.find((call) => call.name === "t3_thread_launch");
    expect(launch?.arguments.interactionMode).toBe("plan");

    const thread = await replayReply(fixture.response);
    expect(thread.state).toBe("finished");
    expect(thread.taskProposal?.error).toBeUndefined();
    expect(thread.taskProposal?.tasks).toHaveLength(3);
    expect(await listTasks()).toEqual([]);

    const created = await post(`${threadPath}/task-drafts`, { distilledAt: thread.distilledAt });
    expect(created.status).toBe(200);
    const tasks = await listTasks();
    expect(tasks).toHaveLength(3);
    expect(tasks.every((task) => task.pendingApproval === true && task.status === "todo")).toBe(true);
    const parent = tasks.find((task) => task.title === "Notes app");
    const storage = tasks.find((task) => task.title === "Store notes");
    const listing = tasks.find((task) => task.title === "List notes");
    if (!parent || !storage || !listing) throw new Error("Expected all captured task titles");
    expect(parent.parentId).toBeUndefined();
    expect(storage.parentId).toBe(parent.id);
    expect(listing).toMatchObject({ parentId: parent.id, dependsOn: [storage.id], sourceThreadId: thread.id });
    expect((await post(`/api/tasks/${storage.id}/t3-run`, {})).status).toBe(400);

    await launchApprovedTask(storage);
  });

  async function launchApprovedTask(task: Task): Promise<void> {
    const approved = await post(`/api/tasks/${task.id}`, { pendingApproval: null }, "PATCH");
    expect(approved.status).toBe(200);
    context.mockState.launchThreadId = TASK_THREAD_ID;
    const response = await post(`/api/tasks/${task.id}/t3-run`, {});
    expect(response.status).toBe(201);
    const { run } = await response.json<{ run: AgentRun }>();
    expect(run).toMatchObject({ state: "working", threadId: TASK_THREAD_ID });
    const launch = context.mockState.toolCalls.findLast((call) => call.name === "t3_thread_launch");
    expect(launch?.arguments.interactionMode).toBeUndefined();
    expect(launch?.arguments.message).toContain("do not pause or set `needsHuman` just to get the plan approved");
    const stored = await (await context.request(`/api/tasks/${task.id}`)).json<Task>();
    expect(stored.status).toBe("in_progress");
    expect(stored.pendingApproval).toBeUndefined();
    expect(stored.needsHuman).toBeUndefined();
  }
});
