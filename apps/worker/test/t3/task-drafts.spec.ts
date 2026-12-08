import { env } from "cloudflare:workers";
import type { Project, ProjectT3Thread, ProjectT3ThreadMessagesResponse, Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext, type T3TestContext } from "./helpers/context";

const JSON_HEADERS = { "Content-Type": "application/json" };
const THREAD_PATH = "thread-plan";
/** An umbrella that waits on nine tasks, each depending on the one before it. */
const STEPS = Array.from({ length: 9 }, (_, index) => ({
  key: `step-${String(index + 1)}`,
  title: `Step ${String(index + 1)}`,
  description: "x".repeat(3_000),
  parent: "umbrella",
  dependsOn: index === 0 ? [] : [`step-${String(index)}`],
  runProfile: { level: "cheap", touches: [`src/step-${String(index + 1)}/**`], parallelSafe: true },
}));
const PLAN = [{ key: "umbrella", title: "Umbrella", dependsOn: STEPS.map((step) => step.key) }, ...STEPS];

describe("T3 Code integration: drafts from a planning conversation (BIT-395)", () => {
  let context: T3TestContext;
  let project: Project;

  beforeEach(async () => {
    context = await createT3TestContext();
    await context.connectT3Host();
    project = await context.createMappedBitigProject();
    context.mockState.launchThreadId = THREAD_PATH;
    await post("", { prompt: "Plan the release", mode: "planning" });
  });

  function post(path: string, body: unknown): Promise<Response> {
    return context.request(`/api/t3/projects/${project.id}/threads${path}`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  }

  async function readThread(afterPosition?: number): Promise<ProjectT3Thread> {
    const query = afterPosition === undefined ? "" : `?after=${String(afterPosition)}`;
    const response = await context.request(`/api/t3/projects/${project.id}/threads/${THREAD_PATH}/messages${query}`);
    return (await response.json<ProjectT3ThreadMessagesResponse>()).thread;
  }

  /** Presses Distill and ends the agent's turn with `reply`. */
  async function distill(reply: (requestedAt: string) => string, archive = false): Promise<void> {
    const response = await post(`/${THREAD_PATH}/distill`, { archive });
    const { distillRequestedAt } = await response.json<ProjectT3Thread>();
    if (!distillRequestedAt) throw new Error("Expected a pending distillation");
    context.mockState.threadStatus = "completed";
    context.mockState.recentRunStatus = "completed";
    context.mockState.threadItems = [
      { position: 0, type: "user_message", text: `Distill ${distillRequestedAt}`, status: "completed" },
      { position: 1, type: "assistant_message", text: reply(distillRequestedAt), status: "completed" },
    ];
  }

  function planReply(tasks: unknown) {
    return (requestedAt: string) =>
      `\`\`\`json\n${JSON.stringify({ requestedAt, summary: "Ship it.", decisions: [], openQuestions: [], tasks })}\n\`\`\``;
  }

  async function listTasks(): Promise<Task[]> {
    return (await context.request(`/api/tasks?projectId=${project.id}`)).json<Task[]>();
  }

  it("creates a ten-task plan once, however often and concurrently Create drafts is sent", async () => {
    await distill(planReply(PLAN));
    // The browser has already paged past the reply, and the plan is longer than a displayed message.
    const { taskProposal, distilledAt, id } = await readThread(1);
    expect(taskProposal?.tasks).toHaveLength(10);
    expect(await listTasks()).toEqual([]);

    const create = () => post(`/${THREAD_PATH}/task-drafts`, { distilledAt });
    const responses = [...(await Promise.all([create(), create(), create()])), await create()];
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);

    const tasks = await listTasks();
    const byTitle = new Map(tasks.map((task) => [task.title, task]));
    expect(tasks).toHaveLength(10);
    expect(tasks.every((task) => task.pendingApproval === true && task.sourceThreadId === id)).toBe(true);
    expect(tasks.map((task) => task.number).sort((a = 0, b = 0) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(byTitle.get("Umbrella")?.dependsOn).toHaveLength(9);
    const second = byTitle.get("Step 2");
    expect(second).toMatchObject({
      parentId: byTitle.get("Umbrella")?.id,
      dependsOn: [byTitle.get("Step 1")?.id],
    });
    expect(await new T3D1Store(env.DB).getTaskRunProfile(second?.id ?? "")).toMatchObject({
      level: "cheap",
      touches: ["src/step-2/**"],
      source: "agent",
    });

    // Distilling again with the same ideas proposes nothing new.
    await distill(planReply(PLAN));
    expect((await readThread()).taskProposal).toEqual({ tasks: [] });
  });

  it("leaves nothing behind when creation fails, and a retry creates the whole plan", async () => {
    await distill(planReply(PLAN));
    const { distilledAt } = await readThread();
    await env.DB.prepare(
      "CREATE TRIGGER fail_step BEFORE INSERT ON tasks WHEN NEW.title = 'Step 5' BEGIN SELECT RAISE(ABORT, 'boom'); END",
    ).run();
    const failed = await post(`/${THREAD_PATH}/task-drafts`, { distilledAt });
    await env.DB.prepare("DROP TRIGGER fail_step").run();
    expect(failed.status).toBe(500);
    expect(await listTasks()).toEqual([]);

    expect((await post(`/${THREAD_PATH}/task-drafts`, { distilledAt })).status).toBe(200);
    expect(await listTasks()).toHaveLength(10);
  });

  it("refuses a proposal the person has not reviewed", async () => {
    await distill(planReply(PLAN));
    await readThread();

    expect((await post(`/${THREAD_PATH}/task-drafts`, { distilledAt: "2020-01-01T00:00:00.000Z" })).status).toBe(400);
    expect(await listTasks()).toEqual([]);
  });

  it("archives only after the proposed tasks were created", async () => {
    await distill(planReply(PLAN), true);
    const reviewed = await readThread();
    expect(reviewed.archivedAt).toBeUndefined();

    const created = await (
      await post(`/${THREAD_PATH}/task-drafts`, { distilledAt: reviewed.distilledAt })
    ).json<ProjectT3Thread>();
    expect(created.archivedAt).toBeDefined();
    expect(created.taskProposal?.createdAt).toBeDefined();
  });

  it("stops waiting and says so when the turn ends without a readable reply", async () => {
    await distill(() => "I could not do that.");
    const thread = await readThread();

    expect(thread.distillRequestedAt).toBeUndefined();
    expect(thread.taskProposal?.error).toContain("Press Distill to try again");
  });
});
