import { DEFAULT_ORGANISATION_ID, RunMilestoneListSchema } from "@bitig/core";
import type { AgentRun, RunMilestone, Task } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { runScheduledUnfinishedTurnSweep } from "../../src/background";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import { createMockT3Fetch } from "./helpers/mock-server";
import type { MockT3ServerState } from "./helpers/mock-state";

const FIRST_TURN_AT = "2026-01-01T00:00:00.000Z";
const SECOND_TURN_AT = "2026-01-01T00:05:00.000Z";

interface UnfinishedFixture {
  readonly mockState: MockT3ServerState;
  readonly request: T3TestContext["request"];
  readonly task: Task;
  readonly run: AgentRun;
  readonly store: T3D1Store;
  readonly storage: D1Storage;
}

/** Launches a run, marks it finished, and leaves the Bitig task in progress with an idle thread. */
async function setupFinishedOpenTask(ctx: T3TestContext, title: string): Promise<UnfinishedFixture> {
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
  await store.updateAgentRunState(task.id, { state: "finished", now: Date.now() });
  markThreadFinished(ctx.mockState, FIRST_TURN_AT);
  return { mockState: ctx.mockState, request: ctx.request, task, run, store, storage };
}

function markThreadFinished(mockState: MockT3ServerState, completedAt: string): void {
  mockState.threadStatus = "completed";
  mockState.recentRunStatus = "completed";
  mockState.activeRunId = null;
  mockState.pendingRequestCount = 0;
  mockState.pendingRequestIds = [];
  mockState.pendingBackgroundTasks = [];
  mockState.recentRunTiming = { completedAt };
}

async function runCronSweep(mockState: MockT3ServerState): Promise<void> {
  await runScheduledUnfinishedTurnSweep(env, { fetchFn: createMockT3Fetch(mockState) });
}

async function nudgeMilestones(request: T3TestContext["request"], taskId: string): Promise<RunMilestone[]> {
  const response = await request(`/api/tasks/${taskId}/run-milestones`);
  expect(response.status).toBe(200);
  return RunMilestoneListSchema.parse(await response.json()).filter(
    (milestone) => milestone.detail.kind === "turn_nudge",
  );
}

function sendCalls(mockState: MockT3ServerState): MockT3ServerState["toolCalls"] {
  return mockState.toolCalls.filter((call) => call.name === "t3_thread_send");
}

describe("T3 Code integration: unfinished turn nudge (BIT-396)", () => {
  let ctx: T3TestContext;

  beforeEach(async () => {
    ctx = await createT3TestContext();
  });

  it("nudges once when a finished run leaves the task open, then escalates needsHuman after a later idle turn", async () => {
    const { task, request, mockState, storage } = await setupFinishedOpenTask(ctx, "Finish me");

    await runCronSweep(mockState);
    await runCronSweep(mockState);

    expect(sendCalls(mockState)).toHaveLength(1);
    expect(String(sendCalls(mockState)[0]?.arguments.message)).toContain("still in progress");
    expect(await nudgeMilestones(request, task.id)).toHaveLength(1);
    expect((await storage.getTask(task.id))?.needsHuman).toBeUndefined();

    markThreadFinished(mockState, SECOND_TURN_AT);
    await runCronSweep(mockState);

    expect(sendCalls(mockState)).toHaveLength(1);
    const updated = await storage.getTask(task.id);
    expect(updated?.needsHuman).toContain("still in progress");
    const nudges = await nudgeMilestones(request, task.id);
    expect(nudges.map((milestone) => milestone.detail)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "turn_nudge", phase: "nudged" }),
        expect.objectContaining({ kind: "turn_nudge", phase: "escalated" }),
      ]),
    );
  });

  it("skips paused runs, umbrellas with active children, and threads with unawaited background work", async () => {
    const paused = await setupFinishedOpenTask(ctx, "Paused");
    await paused.store.controls.setPauseRequested(paused.run.id, true, Date.now());
    await runCronSweep(paused.mockState);
    expect(sendCalls(paused.mockState)).toHaveLength(0);

    ctx = await createT3TestContext();
    const umbrella = await setupFinishedOpenTask(ctx, "Umbrella");
    const child = await (
      await umbrella.request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: umbrella.task.projectId, title: "Child", parentId: umbrella.task.id }),
      })
    ).json<Task>();
    await umbrella.store.addAgentRunChild({
      parentTaskId: umbrella.task.id,
      childTaskId: child.id,
      state: "running",
    });
    await runCronSweep(umbrella.mockState);
    expect(sendCalls(umbrella.mockState)).toHaveLength(0);

    ctx = await createT3TestContext();
    const background = await setupFinishedOpenTask(ctx, "Background make");
    background.mockState.pendingBackgroundTasks = [{ taskId: "cmd-make-1", kind: "command" }];
    await runCronSweep(background.mockState);
    expect(sendCalls(background.mockState)).toHaveLength(0);
  });

  it("lets only one concurrent poll claim the nudge for the same progress period", async () => {
    const { task, request, mockState } = await setupFinishedOpenTask(ctx, "Race me");

    await Promise.all([runCronSweep(mockState), runCronSweep(mockState)]);

    expect(sendCalls(mockState)).toHaveLength(1);
    expect(await nudgeMilestones(request, task.id)).toHaveLength(1);
  });

  it("does not treat a pull-request watch alone as background work that blocks the nudge", async () => {
    const { task, request, mockState } = await setupFinishedOpenTask(ctx, "Watched PR");
    mockState.pendingBackgroundTasks = [
      { taskId: "pull-request-watch:github.com/delirehberi/bitig#7", kind: "monitor", awaited: true },
    ];

    await runCronSweep(mockState);

    expect(sendCalls(mockState)).toHaveLength(1);
    expect(await nudgeMilestones(request, task.id)).toHaveLength(1);
  });
});
