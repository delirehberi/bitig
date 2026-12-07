import { beforeEach, describe, expect, it } from "vitest";
import { defaultIdGenerator, type Task } from "@bitig/core";
import { launchTaskInT3, reportChildMerge } from "../src/t3/service";
import { checkWorkQueueLaunch } from "../src/work-queue/dispatcher";
import {
  HOST_ID,
  SECOND_HOST_ID,
  store,
  queues,
  storage,
  deps,
  events,
  sim,
  setUp,
  host,
  task,
  queue,
  dispatch,
  launches,
} from "./helpers/work-queue-dispatch";

describe("Work queue dispatcher (BIT-203)", () => {
  beforeEach(setUp);

  it("starts cross-project lanes in worktrees and delivers stable idempotency keys", async () => {
    const first = await task("ONE");
    const second = await task("TWO");
    const queued = await queue([first, second]);
    await dispatch();
    expect(launches()).toHaveLength(2);
    expect(launches().map((call) => call.args.clientRequestId)).toEqual(
      queued.entries.map((entry) => `wq:${entry.id}`),
    );
    expect(launches().map((call) => call.args.workspaceStrategy)).toEqual([
      { type: "worktree", baseRef: "HEAD", branch: "bitig/ONE-1" },
      { type: "worktree", baseRef: "HEAD", branch: "bitig/TWO-1" },
    ]);
    await dispatch();
    expect(launches()).toHaveLength(2);
    expect((await queues.listEntries(queued.id)).map((entry) => entry.state)).toEqual(["running", "running"]);
    expect(events.some((event) => event.type === "work_queue_item.updated")).toBe(true);
  });

  it("reserves the last host slot atomically across concurrent dispatchers", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const first = await task("ONE");
    const second = await task("TWO");
    await queue([first, second]);
    await Promise.all([dispatch(), dispatch()]);
    expect(launches()).toHaveLength(1);
    expect((await store.listAgentRuns()).filter((run) => run.state === "working")).toHaveLength(1);
  });

  it("counts non-queue runs against the host cap and isolates other hosts", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const outside = await task("EXT");
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: outside.id,
      hostId: HOST_ID,
      t3ProjectId: "external",
      threadId: "external",
      state: "working",
      startedAt: sim.tick,
      updatedAt: sim.tick,
    });
    const held = await task("ONE");
    await host(SECOND_HOST_ID);
    const free = await task("TWO", SECOND_HOST_ID);
    const queued = await queue([held, free]);
    await dispatch();
    expect(launches()).toHaveLength(1);
    expect((await queues.listEntries(queued.id))[0]?.waitingReason).toContain("cap");
    await store.updateAgentRunState(outside.id, { state: "finished", now: ++sim.tick });
    await dispatch();
    expect(launches()).toHaveLength(2);
  });

  it("waits for dependencies and completes a successful single-task lane", async () => {
    const dependency = await task("DEP");
    const dependent = await task("NEXT");
    await storage.updateTask(dependent.id, { dependsOn: [dependency.id] });
    const queued = await queue([dependency, dependent]);
    await dispatch();
    expect(launches()).toHaveLength(1);
    await storage.completeTask(dependency.id);
    await store.updateAgentRunState(dependency.id, { state: "finished", now: ++sim.tick });
    await dispatch();
    expect(launches()).toHaveLength(2);
    expect((await queues.listEntries(queued.id))[0]?.state).toBe("done");
  });

  it("launches only the umbrella and requires a reported merge for its dependents", async () => {
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const second = await storage.saveTask({
      projectId: parent.projectId,
      title: "second",
      parentId: parent.id,
      dependsOn: [first.id],
    });
    const queued = await queue([first, second], parent.id);
    await dispatch();
    expect(launches()).toHaveLength(1);
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("working");
    expect(await store.getAgentRunByTaskId(first.id)).toBeUndefined();
    await storage.completeTask(first.id);
    await store.addAgentRunChild({
      parentTaskId: parent.id,
      childTaskId: first.id,
      state: "done",
      startedAt: sim.tick,
    });
    await expect(checkWorkQueueLaunch(deps, second.id)).rejects.toThrow("merged");
    await reportChildMerge(deps, { parentTaskId: parent.id, childTaskId: first.id, mergedSha: "a".repeat(40) });
    await expect(checkWorkQueueLaunch(deps, second.id)).resolves.toBeDefined();
    expect((await queues.listEntries(queued.id))[1]?.state).toBe("waiting");
  });

  it("starts the next batch for an idle queue umbrella whose own child start hit the host cap", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 2);
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const second = await storage.saveTask({
      projectId: parent.projectId,
      title: "second",
      parentId: parent.id,
      dependsOn: [first.id],
    });
    const queued = await queue([first, second], parent.id);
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
    await storage.completeTask(first.id);
    await store.addAgentRunChild({
      parentTaskId: parent.id,
      childTaskId: first.id,
      state: "done",
      startedAt: sim.tick,
    });
    await reportChildMerge(deps, { parentTaskId: parent.id, childTaskId: first.id, mergedSha: "a".repeat(40) });
    // Two unrelated sessions fill the host while the umbrella merges, so its own start is held.
    const outsiders: Task[] = [];
    for (const key of ["EXA", "EXB"]) {
      const outside = await task(key);
      outsiders.push(outside);
      await store.saveAgentRun({
        id: defaultIdGenerator(),
        taskId: outside.id,
        hostId: HOST_ID,
        t3ProjectId: key,
        threadId: key,
        state: "working",
        startedAt: sim.tick,
        updatedAt: sim.tick,
      });
    }
    await dispatch();
    expect(launches()).toHaveLength(1);
    // The umbrella ends its turn; one outside session finishes. Nothing but the dispatcher is left to start the child.
    await store.updateAgentRunState(parent.id, { state: "finished", now: ++sim.tick });
    await store.updateAgentRunState(outsiders[0]?.id ?? "", { state: "finished", now: ++sim.tick });
    await dispatch();
    expect(launches()).toHaveLength(2);
    expect(launches()[1]?.args.workspaceStrategy).toMatchObject({
      branch: expect.stringContaining("bitig/") as unknown,
    });
    expect((await store.getAgentRunChild(parent.id, second.id))?.state).toBe("running");
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("waiting_subagent");
    expect((await queues.listEntries(queued.id))[1]?.state).toBe("running");
    await dispatch();
    expect(launches()).toHaveLength(2);
  });

  it("does not count a waiting umbrella or a child's own umbrella against the host cap", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const parent = await task("UMB");
    const child = await storage.saveTask({ projectId: parent.projectId, title: "child", parentId: parent.id });
    await queue([child], parent.id);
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
    // The working umbrella fills the only slot, yet its own child may take it.
    const started = await launchTaskInT3(deps, {
      taskRef: child.id,
      parentTaskRef: parent.id,
      workspaceStrategy: "worktree",
    });
    expect(started.run.state).toBe("working");
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("waiting_subagent");
  });
});
