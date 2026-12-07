import { beforeEach, describe, expect, it } from "vitest";
import { defaultIdGenerator } from "@bitig/core";
import { dispatchQueuedTaskT3Run, startReadyChildrenInT3 } from "../src/t3/service";
import {
  HOST_ID,
  HOUR_MS,
  store,
  queues,
  storage,
  deps,
  calls,
  sim,
  setUp,
  task,
  queue,
  dispatch,
  launches,
} from "./helpers/work-queue-dispatch";

describe("Work queue dispatcher (BIT-203)", () => {
  beforeEach(setUp);

  it("persists offline launches as ready and drains exactly once after reconnection", async () => {
    const candidate = await task("OFF");
    const queued = await queue([candidate]);
    sim.offline = true;
    await dispatch();
    expect((await store.getAgentRunByTaskId(candidate.id))?.state).toBe("queued");
    expect((await queues.listEntries(queued.id))[0]?.state).toBe("ready");
    await dispatch();
    sim.offline = false;
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(launches()).toHaveLength(1);
  });

  it("does not deliver an offline launch while paused; resumes without a duplicate", async () => {
    const candidate = await task("PAU");
    const queued = await queue([candidate]);
    sim.offline = true;
    await dispatch();
    await queues.transitionQueue(queued.id, "paused", ++sim.tick);
    sim.offline = false;
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(launches()).toHaveLength(0);
    await queues.transitionQueue(queued.id, "active", ++sim.tick);
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(launches()).toHaveLength(1);
  });

  it("isolates failures, leaves dependents waiting, and allows an explicit fresh retry", async () => {
    const failed = await task("BAD");
    const waiting = await task("WAIT");
    const unrelated = await task("GOOD");
    await storage.updateTask(waiting.id, { dependsOn: [failed.id] });
    const queued = await queue([failed, waiting, unrelated]);
    await dispatch();
    await store.updateAgentRunState(failed.id, { state: "failed", now: ++sim.tick });
    await dispatch();
    expect((await queues.listEntries(queued.id)).map((entry) => entry.state)).toEqual(["failed", "waiting", "running"]);
    const retry = await queues.addEntry({
      id: defaultIdGenerator(),
      queueId: queued.id,
      taskId: failed.id,
      lane: failed.projectId,
      position: 3,
      now: ++sim.tick,
    });
    await dispatch();
    expect(launches().at(-1)?.args.clientRequestId).toBe(`wq:${retry.id}`);
  });

  it("keeps a session that paused mid-task running, not failed, and clears the pause when it resumes", async () => {
    const paused = await task("ASK");
    const queued = await queue([paused]);
    await dispatch();
    await store.updateAgentRunState(paused.id, { state: "finished", now: ++sim.tick });
    await dispatch();
    let [entry] = await queues.listEntries(queued.id);
    expect(entry?.state).toBe("running");
    expect(entry?.waitingReason).toContain("Waiting on you");
    await store.updateAgentRunState(paused.id, { state: "working", now: ++sim.tick });
    await dispatch();
    [entry] = await queues.listEntries(queued.id);
    expect(entry?.state).toBe("running");
    expect(entry?.waitingReason ?? null).toBeNull();
  });

  it("recovers a failed latest entry whose task was finished or whose session is working again", async () => {
    const done = await task("DONE");
    const revived = await task("BACK");
    const queued = await queue([done, revived]);
    await dispatch();
    for (const candidate of [done, revived])
      await store.updateAgentRunState(candidate.id, { state: "failed", now: ++sim.tick });
    await dispatch();
    expect((await queues.listEntries(queued.id)).map((entry) => entry.state)).toEqual(["failed", "failed"]);
    await storage.completeTask(done.id);
    await store.updateAgentRunState(revived.id, { state: "working", now: ++sim.tick });
    await dispatch();
    const states = (await queues.listEntries(queued.id)).map((entry) => entry.state);
    expect(states[0]).toMatch(/merged|done/);
    expect(states[1]).toBe("running");
  });

  it("lets an umbrella stop waiting on a child session that paused mid-task", async () => {
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const queued = await queue([first], parent.id);
    await dispatch();
    const umbrellaRun = await store.getAgentRunByTaskId(parent.id);
    if (!umbrellaRun) throw new Error("Expected umbrella run");
    await store.updateAgentRunGitMetadata(
      parent.id,
      umbrellaRun.id,
      umbrellaRun.threadId,
      { branch: "bitig/UMB-1", headSha: "a".repeat(40), worktreePath: "/tmp/umb", dirty: false },
      ++sim.tick,
    );
    await store.updateAgentRunState(parent.id, { state: "finished", now: ++sim.tick });
    await dispatch();
    expect((await store.getAgentRunChild(parent.id, first.id))?.state).toBe("running");
    // The child asks a question in a comment and ends its turn before its task is done.
    await storage.updateTask(first.id, { status: "in_progress" });
    await store.updateAgentRunState(first.id, { state: "finished", now: ++sim.tick });
    await startReadyChildrenInT3(deps, { parentTaskRef: parent.id, actor: "test" });
    expect((await store.getAgentRunChild(parent.id, first.id))?.state).toBe("needs_human");
    await dispatch();
    const [entry] = await queues.listEntries(queued.id);
    expect(entry?.state).toBe("running");
    expect(entry?.waitingReason).toContain("Waiting on you");
  });

  it("finishes a queue whose failed attempt was retried after the task got done outside the queue", async () => {
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const queued = await queue([first], parent.id);
    await dispatch();
    const [original] = await queues.listEntries(queued.id);
    if (!original) throw new Error("Expected an entry");
    await queues.transitionEntry(original.id, { to: "running", now: ++sim.tick });
    await queues.transitionEntry(original.id, {
      to: "failed",
      waitingReason: "Run ended before the task was completed",
      now: ++sim.tick,
    });
    const retry = await queues.addEntry({
      id: defaultIdGenerator(),
      queueId: queued.id,
      taskId: first.id,
      lane: first.projectId,
      position: 1,
      umbrellaTaskId: parent.id,
      now: ++sim.tick,
    });
    await queues.transitionEntry(retry.id, { to: "skipped", waitingReason: "Task is done", now: ++sim.tick });
    // The child finished without a reported merge, and the umbrella task is done.
    await storage.completeTask(first.id);
    await storage.completeTask(parent.id);
    await dispatch();
    expect((await queues.listEntries(queued.id)).map((entry) => entry.state)).toEqual(["done", "skipped"]);
    expect((await queues.getQueue(queued.id))?.state).toBe("done");
  });

  it("delivers a person's comment to a session whose queue entry failed", async () => {
    const candidate = await task("MSG");
    const queued = await queue([candidate]);
    await dispatch();
    await store.updateAgentRunState(candidate.id, { state: "failed", now: ++sim.tick });
    await dispatch();
    expect((await queues.listEntries(queued.id))[0]?.state).toBe("failed");
    await store.requests.enqueue({
      id: defaultIdGenerator(),
      hostId: HOST_ID,
      taskId: candidate.id,
      kind: "message",
      payload: JSON.stringify({
        hostId: HOST_ID,
        prompt: "approved, go ahead",
        clientRequestId: "c1:r1",
        taskLabel: "MSG-1",
      }),
      now: ++sim.tick,
    });
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(calls.some((call) => call.name === "t3_thread_send")).toBe(true);
  });

  it.each(["archived", "approval", "parent", "dependency"])(
    "rechecks %s edits immediately before offline delivery",
    async (edit) => {
      const candidate = await task("EDIT");
      await queue([candidate]);
      sim.offline = true;
      await dispatch();
      if (edit === "archived") await storage.updateTask(candidate.id, { status: "archived" });
      if (edit === "approval") await storage.updateTask(candidate.id, { pendingApproval: true });
      if (edit === "dependency") {
        const dependency = await task("DEP");
        await storage.updateTask(candidate.id, { dependsOn: [dependency.id] });
      }
      if (edit === "parent") {
        const parent = await storage.saveTask({ projectId: candidate.projectId, title: "new parent" });
        await storage.updateTask(candidate.id, { parentId: parent.id });
      }
      sim.offline = false;
      await dispatchQueuedTaskT3Run(deps, candidate.id);
      expect(launches()).toHaveLength(0);
    },
  );

  it("pauses a queue when T3 sign-in expires", async () => {
    const candidate = await task("EXP");
    const queued = await queue([candidate]);
    sim.tick += HOUR_MS;
    await dispatch();
    expect((await queues.getQueue(queued.id))?.state).toBe("paused");
    expect(launches()).toHaveLength(0);
  });
});
