import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { storeRunState } from "../src/t3/service/run-state";
import { syncWorkStallsAfterRunChange } from "../src/work-stall/sync";
import { runScheduledWorkStallSweep } from "../src/work-stall/scheduled";
import {
  deps,
  dispatch,
  events,
  HOST_ID,
  queue,
  queues,
  setUp,
  sim,
  storage,
  store,
  task,
} from "./helpers/work-queue-dispatch";
import { answerThreadReads, MINUTE_MS, openStalls, stallsAfter, startedRun } from "./helpers/work-stalls";

const stallEvents = () => events.flatMap((event) => (event.type === "work_stall.updated" ? [event.stall] : []));

describe("stalled work detection (#BIT-456)", () => {
  beforeEach(setUp);

  it("stores a stall once, keeps it over later sweeps and clears it when the run works again", async () => {
    const stuck = await task("ONE");
    await startedRun(stuck, "finished");
    expect(await stallsAfter(10)).toEqual([]);

    const [stall] = await stallsAfter(10);
    expect(stall).toMatchObject({ subject: "task", subjectId: stuck.id, code: "run_ended" });
    expect(stall?.reason).toContain("ONE-1");
    expect((await stallsAfter(5))[0]).toEqual(stall);
    expect(stallEvents()).toEqual([stall]);

    await store.updateAgentRunState(stuck.id, { state: "working", now: sim.tick });
    expect(await stallsAfter(0)).toEqual([]);
    expect(stallEvents().at(-1)).toMatchObject({ id: stall?.id, clearedAt: new Date(sim.tick).toISOString() });
  });

  it("flags the queue entry that waits on stalled work, and the queue once nothing moved for long enough", async () => {
    const dependency = await task("DEP");
    const dependent = await task("NEXT");
    await storage.updateTask(dependent.id, { dependsOn: [dependency.id] });
    const queued = await queue([dependency, dependent]);
    await dispatch();
    await store.updateAgentRunState(dependency.id, { state: "failed", now: ++sim.tick });
    await dispatch();

    const early = await stallsAfter(0);
    expect(early.map((stall) => stall.code).sort()).toEqual(["dependency_stalled", "run_ended"]);
    expect(early.find((stall) => stall.code === "run_ended")?.queueEntryId).toBe(queued.entries[0]?.id);
    expect(early.find((stall) => stall.code === "dependency_stalled")).toMatchObject({
      subject: "queue_entry",
      subjectId: queued.entries[1]?.id,
      taskId: dependent.id,
    });

    const late = await stallsAfter(31);
    expect(late.find((stall) => stall.subject === "queue")).toMatchObject({
      subjectId: queued.id,
      code: "queue_no_progress",
    });
  });

  it("does not flag a queue that waits for a host slot or a known provider reset", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    await startedRun(await task("EXT"), "working");
    const queued = await queue([await task("ONE")]);
    await dispatch();
    expect((await queues.listEntries(queued.id))[0]?.waitingReason).toContain("cap");
    expect(await stallsAfter(45)).toEqual([]);
  });

  it("flags a queue that the expired T3 sign-in paused", async () => {
    const queued = await queue([await task("ONE")]);
    sim.tick += 61 * MINUTE_MS;
    await dispatch();
    expect((await queues.getQueue(queued.id))?.state).toBe("paused");
    expect(await stallsAfter(0)).toMatchObject([{ subject: "queue", code: "host_sign_in_expired" }]);
  });

  it("detects after a run ends, without waiting for the cron", async () => {
    const run = await startedRun(await task("ONE"), "working");
    await storeRunState({ ...deps, dispatchingWorkQueue: false }, run, "failed", sim.tick);
    expect(await openStalls()).toMatchObject([{ taskId: run.taskId, code: "run_ended" }]);
  });

  it("leaves detection to the cron while the dispatcher itself changes runs", async () => {
    await startedRun(await task("ONE"), "failed");
    await syncWorkStallsAfterRunChange({ ...deps, dispatchingWorkQueue: true });
    expect(await openStalls()).toEqual([]);
  });
});

describe("scheduled stall sweep (#BIT-456)", () => {
  beforeEach(setUp);

  const sweep = () => runScheduledWorkStallSweep(env, { fetchFn: deps.fetchFn, now: () => sim.tick });

  it("reads why an older run ended and tells it in the reason", async () => {
    const run = await startedRun(await task("ONE"), "finished");
    answerThreadReads("completed", { type: "error", text: "Usage limit reached" });
    sim.tick += 20 * MINUTE_MS;
    await sweep();

    const [stall] = await openStalls();
    expect(stall?.reason).toContain("Usage limit reached");
    expect((await store.getAgentRunByTaskId(run.taskId))?.endReason).toMatchObject({ category: "quota" });
  });

  it("explains an umbrella whose turn hit a limit while it waited on children that ended", async () => {
    const umbrella = await task("UMB");
    await startedRun(umbrella, "waiting_subagent");
    answerThreadReads("completed", { type: "error", text: "Usage limit reached" });
    sim.tick += 20 * MINUTE_MS;
    await sweep();

    const [stall] = await openStalls();
    expect(stall).toMatchObject({ taskId: umbrella.id, code: "umbrella_children_idle" });
    expect(stall?.reason).toContain("Usage limit reached");
  });

  it("still stores the stall when the host cannot be read", async () => {
    await startedRun(await task("ONE"), "finished");
    sim.offline = true;
    sim.tick += 20 * MINUTE_MS;
    await sweep();
    expect(await openStalls()).toMatchObject([{ code: "run_ended" }]);
  });
});
