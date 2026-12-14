import { DEFAULT_ORGANISATION_ID, RunMilestoneListSchema } from "@bitig/core";
import type { AgentRun, RunMilestone, Task } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { runScheduledSilentRunSweep } from "../../src/background";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import { createMockT3Fetch } from "./helpers/mock-server";
import type { MockT3ServerState } from "./helpers/mock-state";

const SILENT_EVENT_AGE_MS = 30 * 60_000;
const LATER_SILENT_EVENT_AGE_MS = 20 * 60_000;
const LIVE_THREAD_ID = "thread-abc-123";
const LIVE_RUN_ID = "run-live";
const RECENT_WINDOW_MS = 60_000;

interface SilentFixture {
  readonly mockState: MockT3ServerState;
  readonly request: T3TestContext["request"];
  readonly task: Task;
  readonly run: AgentRun;
  readonly store: T3D1Store;
  readonly storage: D1Storage;
  /** The timestamp of the thread's last event, which the silent run keeps as its activity time. */
  readonly eventAt: string;
}

/** One task with a launched run whose T3 thread reports a turn in progress. */
async function launchTaskRun(
  ctx: T3TestContext,
  title: string,
): Promise<Omit<SilentFixture, "mockState" | "request" | "eventAt">> {
  await ctx.connectT3Host();
  const project = await ctx.createMappedBitigProject();
  const task = await (
    await ctx.request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, title }),
    })
  ).json<Task>();
  await ctx.request(`/api/tasks/${task.id}/t3-run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId: DEFAULT_ORGANISATION_ID });
  const run = await store.getAgentRunByTaskId(task.id);
  if (!run) throw new Error("Missing launched run");
  return { task, run, store, storage };
}

/** Makes the thread look like a turn that has gone quiet: its last item is old and nothing is pending. */
function makeSilent(mockState: MockT3ServerState): string {
  const eventAt = new Date(Date.now() - SILENT_EVENT_AGE_MS).toISOString();
  mockState.threadStatus = "running";
  mockState.activeRunId = LIVE_RUN_ID;
  mockState.threadItems = [
    { itemId: "last-item", type: "assistant_message", position: 0, createdAt: eventAt, updatedAt: eventAt },
  ];
  return eventAt;
}

/** Replaces the thread's items with a single event at `at`, which is what a live turn looks like after it moves on. */
function setThreadActivity(mockState: MockT3ServerState, at: string): void {
  mockState.threadItems = [
    { itemId: `item-${at}`, type: "assistant_message", position: 0, createdAt: at, updatedAt: at },
  ];
}

async function setupSilentRun(ctx: T3TestContext, title: string): Promise<SilentFixture> {
  const fixture = await launchTaskRun(ctx, title);
  const eventAt = makeSilent(ctx.mockState);
  return { ...fixture, mockState: ctx.mockState, request: ctx.request, eventAt };
}

/** The cron pass, run against the mock host and with no browser connected to the realtime hub. */
async function runCronSweep(mockState: MockT3ServerState): Promise<void> {
  await runScheduledSilentRunSweep(env, { fetchFn: createMockT3Fetch(mockState) });
}

async function idleMilestones(request: T3TestContext["request"], taskId: string): Promise<RunMilestone[]> {
  const response = await request(`/api/tasks/${taskId}/run-milestones`);
  expect(response.status).toBe(200);
  return RunMilestoneListSchema.parse(await response.json()).filter(
    (milestone) => milestone.detail.kind === "stuck" && milestone.detail.reason === "idle",
  );
}

function restartRequest(request: T3TestContext["request"], taskId: string, runId: string): Promise<Response> {
  return request(`/api/tasks/${taskId}/t3-run/control`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "restart", runId, requestId: crypto.randomUUID() }),
  });
}

describe("T3 Code integration: silent runs and restart (BIT-393)", () => {
  let ctx: T3TestContext;

  beforeEach(async () => {
    ctx = await createT3TestContext();
  });

  it("records one idle milestone for a run whose thread went quiet, from the cron without a browser tab", async () => {
    const { task, run, store, request, mockState, eventAt } = await setupSilentRun(ctx, "Silent turn");

    await runCronSweep(mockState);
    await runCronSweep(mockState);

    expect(await idleMilestones(request, task.id)).toHaveLength(1);
    const stored = await store.getAgentRunByTaskId(task.id);
    expect(stored?.lastActivityAt).toBe(eventAt);
    expect(stored?.id).toBe(run.id);
  });

  it("stores the last error of a silent run as its end reason, and clears it once the thread moves on (#BIT-459)", async () => {
    const { task, store, mockState, eventAt } = await setupSilentRun(ctx, "Silent on a limit");
    mockState.threadItems = [
      {
        itemId: "limit",
        type: "error",
        text: "RESOURCE_EXHAUSTED: quota exceeded",
        position: 0,
        createdAt: eventAt,
        updatedAt: eventAt,
      },
    ];

    await runCronSweep(mockState);
    expect(await store.getAgentRunByTaskId(task.id)).toMatchObject({
      state: "working",
      endReason: { category: "quota", text: "RESOURCE_EXHAUSTED: quota exceeded" },
    });

    setThreadActivity(mockState, new Date().toISOString());
    await runCronSweep(mockState);
    expect((await store.getAgentRunByTaskId(task.id))?.endReason).toBeUndefined();
  });

  it("does not treat a quiet run with awaited background work as silent", async () => {
    const { task, store, request, mockState } = await setupSilentRun(ctx, "Long test run");
    mockState.pendingBackgroundTasks = [{ taskId: "bg-test", kind: "command", awaited: true }];

    await runCronSweep(mockState);

    expect(await idleMilestones(request, task.id)).toEqual([]);
    const stored = await store.getAgentRunByTaskId(task.id);
    expect(Date.parse(stored?.lastActivityAt ?? "")).toBeGreaterThan(Date.now() - RECENT_WINDOW_MS);
  });

  it("does not let a pull-request watch keep a silent run alive", async () => {
    const { task, request, mockState } = await setupSilentRun(ctx, "Watched PR");
    mockState.pendingBackgroundTasks = [
      { taskId: "pull-request-watch:github.com/delirehberi/bitig#7", kind: "monitor", awaited: true },
    ];

    await runCronSweep(mockState);

    expect(await idleMilestones(request, task.id)).toHaveLength(1);
  });

  it("restarts a silent run in place: interrupts the dead turn and continues the same thread without a second launch", async () => {
    const { task, run, store, request, mockState } = await setupSilentRun(ctx, "Restart me");
    await runCronSweep(mockState);

    const response = await restartRequest(request, task.id, run.id);

    expect(response.status).toBe(200);
    const calledTools = mockState.toolCalls.map((call) => call.name);
    expect(calledTools).toContain("t3_thread_interrupt");
    expect(calledTools.filter((name) => name === "t3_thread_launch")).toHaveLength(1);
    const sentMessages = mockState.toolCalls.filter((call) => call.name === "t3_thread_send");
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]?.arguments.threadId).toBe(LIVE_THREAD_ID);
    expect(String(sentMessages[0]?.arguments.message)).toContain(task.id);

    const restarted = await store.getAgentRunByTaskId(task.id);
    expect(restarted?.id).toBe(run.id);
    expect(restarted?.state).toBe("working");
    expect(Date.parse(restarted?.lastActivityAt ?? "")).toBeGreaterThan(Date.now() - RECENT_WINDOW_MS);
  });

  it("refuses to restart a run whose thread is still producing events", async () => {
    const { task, run, request, mockState } = await setupSilentRun(ctx, "Still busy");
    mockState.threadItems = [
      {
        itemId: "fresh-item",
        type: "assistant_message",
        position: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    await runCronSweep(mockState);

    const response = await restartRequest(request, task.id, run.id);

    expect(response.status).toBe(409);
    expect(mockState.toolCalls.map((call) => call.name)).not.toContain("t3_thread_interrupt");
  });

  it("does not treat a stored quiet time as silence once the thread is working again, and refuses its restart", async () => {
    const { task, run, store, request, mockState, eventAt } = await setupSilentRun(ctx, "Back to work");
    await store.recordAgentRunActivity(run, Date.parse(eventAt));
    setThreadActivity(mockState, new Date().toISOString());

    await runCronSweep(mockState);
    const response = await restartRequest(request, task.id, run.id);

    expect(await idleMilestones(request, task.id)).toEqual([]);
    expect(response.status).toBe(409);
    expect(mockState.toolCalls.map((call) => call.name)).not.toContain("t3_thread_interrupt");
  });

  it("refuses to restart a run the sweep confirmed silent once its thread is active again, without interrupting", async () => {
    const { task, run, request, mockState } = await setupSilentRun(ctx, "Woke up");
    await runCronSweep(mockState);
    expect(await idleMilestones(request, task.id)).toHaveLength(1);
    setThreadActivity(mockState, new Date().toISOString());

    const response = await restartRequest(request, task.id, run.id);

    expect(response.status).toBe(409);
    expect(mockState.toolCalls.map((call) => call.name)).not.toContain("t3_thread_interrupt");
  });

  it("records a second idle milestone when a run goes silent again after activity, one per silent period", async () => {
    const { task, mockState, request } = await setupSilentRun(ctx, "Quiet twice");
    await runCronSweep(mockState);
    await runCronSweep(mockState);
    expect(await idleMilestones(request, task.id)).toHaveLength(1);

    setThreadActivity(mockState, new Date().toISOString());
    await runCronSweep(mockState);
    setThreadActivity(mockState, new Date(Date.now() - LATER_SILENT_EVENT_AGE_MS).toISOString());
    await runCronSweep(mockState);
    await runCronSweep(mockState);

    expect(await idleMilestones(request, task.id)).toHaveLength(2);
  });

  it("restarts a dead umbrella with a finished child: hands the child over to the same thread and starts no second run", async () => {
    const { task, run, store, storage, request, mockState } = await setupSilentRun(ctx, "Umbrella");
    const child = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: task.projectId, title: "Finished child", parentId: task.id }),
      })
    ).json<Task>();
    await storage.updateTask(child.id, { status: "done" }, { actor: "test" });
    await store.addAgentRunChild({ parentTaskId: task.id, childTaskId: child.id, state: "running" });
    await runCronSweep(mockState);
    expect(await idleMilestones(request, task.id)).toHaveLength(1);

    const response = await restartRequest(request, task.id, run.id);

    expect(response.status).toBe(200);
    const calledTools = mockState.toolCalls.map((call) => call.name);
    expect(calledTools.filter((name) => name === "t3_thread_launch")).toHaveLength(1);
    const handBack = mockState.toolCalls.filter((call) => call.name === "t3_thread_send");
    expect(handBack).toHaveLength(1);
    expect(String(handBack[0]?.arguments.message)).toContain(child.title);
    const restarted = await store.getAgentRunByTaskId(task.id);
    expect(restarted?.id).toBe(run.id);
    expect(restarted?.state).toBe("working");
    expect(restarted?.waitingForTaskId).toBeUndefined();
  });
});
