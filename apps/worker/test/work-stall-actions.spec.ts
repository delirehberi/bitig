import { beforeEach, describe, expect, it } from "vitest";
import type { Task, WorkStall, WorkStallAction } from "@bitig/core";
import { actOnWorkStall } from "../src/work-stall/actions";
import {
  calls,
  dispatch,
  launches,
  queue,
  queues,
  runFor,
  setUp,
  sim,
  storage,
  store,
  task,
} from "./helpers/work-queue-dispatch";
import { answerThreadReads, openStalls, stallDeps, stallsAfter, startedRun } from "./helpers/work-stalls";

const ACTOR = { id: "01a1ac95-b471-7100-a809-21f894f9c1cd", name: "Emre" };

const act = (stall: WorkStall | undefined, action: WorkStallAction) =>
  actOnWorkStall(stallDeps(), {
    stallId: stall?.id ?? "",
    action,
    actor: ACTOR,
    signal: AbortSignal.timeout(10_000),
  });

const messages = () => calls.filter((call) => call.name === "t3_thread_send");

/** A queued task whose launched run failed. */
async function failedQueueItem(): Promise<{ task: Task; queueId: string; stall: WorkStall | undefined }> {
  const failed = await task("ONE");
  const { id: queueId } = await queue([failed]);
  await dispatch();
  await storage.updateTask(failed.id, { status: "in_progress" });
  await store.updateAgentRunState(failed.id, { state: "failed", now: ++sim.tick });
  await dispatch();
  const [stall] = await stallsAfter(0);
  return { task: failed, queueId, stall };
}

describe("stall actions (#BIT-456)", () => {
  beforeEach(setUp);

  it("restarts an ended run in its own thread and clears the stall", async () => {
    const { task: failed, queueId, stall } = await failedQueueItem();
    const before = await runFor(failed.id);
    answerThreadReads("completed");

    const cleared = await act(stall, "restart");

    expect(cleared).toMatchObject({ id: stall?.id });
    expect(cleared.clearedAt).not.toBeNull();
    expect(messages()).toHaveLength(1);
    expect(messages()[0]?.args).toMatchObject({ threadId: before.threadId });
    expect(launches()).toHaveLength(1);
    expect(await runFor(failed.id)).toMatchObject({ id: before.id, state: "working" });
    await dispatch();
    expect((await queues.listEntries(queueId))[0]?.state).toBe("running");
    const kinds = (await store.milestones.listByTask(failed.id)).map((milestone) => milestone.detail.kind);
    expect(kinds).toContain("resumed");
  });

  it("asks a restarted umbrella for the clean Git metadata its children need", async () => {
    const umbrella = await task("UMB");
    await storage.saveTask({ projectId: umbrella.projectId, title: "child", parentId: umbrella.id });
    await startedRun(umbrella, "finished");
    const [stall] = await stallsAfter(20);
    expect(stall?.code).toBe("umbrella_missing_git");
    answerThreadReads("completed");

    await act(stall, "restart");

    expect(JSON.stringify(messages()[0]?.args)).toContain("report_t3_git_metadata");
  });

  it("does not touch a thread that works again or cannot be read", async () => {
    await startedRun(await task("ONE"), "finished");
    const [stall] = await stallsAfter(20);
    answerThreadReads("running");
    await expect(act(stall, "restart")).rejects.toThrow("active again");
    sim.offline = true;
    await expect(act(stall, "restart")).rejects.toThrow("could not be read");
    expect(messages()).toEqual([]);
    expect(await openStalls()).toHaveLength(1);
  });

  it("refuses an action on a stall that has cleared", async () => {
    const { task: failed, stall } = await failedQueueItem();
    await store.updateAgentRunState(failed.id, { state: "working", now: ++sim.tick });
    await expect(act(stall, "skip")).rejects.toThrow("no longer stalled");
    expect((await storage.getTask(failed.id))?.status).toBe("in_progress");
  });

  it.each([
    { action: "skip", state: "skipped" },
    { action: "remove", state: "cancelled" },
  ] as const)("$action takes the item out of the queue and returns its task to the backlog", async (testCase) => {
    const { task: failed, queueId, stall } = await failedQueueItem();

    const cleared = await act(stall, testCase.action);

    expect(cleared.clearedAt).not.toBeNull();
    expect((await queues.listEntries(queueId))[0]?.state).toBe(testCase.state);
    expect((await storage.getTask(failed.id))?.status).toBe("todo");
    await dispatch();
    expect((await queues.getQueue(queueId))?.state).toBe("done");
    expect(launches()).toHaveLength(1);
  });

  it("stops a silent run before it skips the item", async () => {
    const silent = await task("ONE");
    const { id: queueId } = await queue([silent]);
    await dispatch();
    await storage.updateTask(silent.id, { status: "in_progress" });
    await store.setAgentRunSilentSince(await runFor(silent.id), sim.tick);
    await dispatch();
    const [stall] = await stallsAfter(1);
    expect(stall?.code).toBe("run_silent");

    await act(stall, "skip");

    expect(calls.some((call) => call.name === "t3_thread_interrupt")).toBe(true);
    expect((await runFor(silent.id)).state).toBe("stopped");
    expect((await queues.listEntries(queueId))[0]?.state).toBe("skipped");
  });

  it("retries an entry whose launch failed", async () => {
    sim.launchError = "Worktree is broken";
    const failed = await task("ONE");
    const { id: queueId } = await queue([failed]);
    await dispatch();
    const [stall] = await stallsAfter(0);
    expect(stall?.reason).toContain("Worktree is broken");

    await act(stall, "restart");

    expect((await queues.listEntries(queueId)).map((entry) => entry.state)).toEqual(["failed", "waiting"]);
    expect(await openStalls()).toEqual([]);
    sim.launchError = undefined;
    await dispatch();
    expect((await runFor(failed.id)).state).toBe("working");
  });

  it("refuses to restart work that waits on another stalled task", async () => {
    const dependency = await task("DEP");
    const dependent = await task("NEXT");
    await storage.updateTask(dependent.id, { dependsOn: [dependency.id] });
    await startedRun(dependency, "failed");
    await queue([dependent]);
    const stall = (await stallsAfter(0)).find((candidate) => candidate.code === "dependency_stalled");
    await expect(act(stall, "restart")).rejects.toThrow("Cannot restart");
  });
});
