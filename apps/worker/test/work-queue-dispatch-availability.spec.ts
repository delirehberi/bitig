import { beforeEach, describe, expect, it } from "vitest";
import { defaultIdGenerator } from "@bitig/core";
import { dispatchQueuedTaskT3Run, launchTaskInT3, startReadyChildrenInT3 } from "../src/t3/service";
import { reserveWorkQueueLaunch, WorkQueueCapReachedError, WorkQueueHeldError } from "../src/work-queue/dispatcher";
import { formatAllProvidersAtLimit } from "../src/work-queue/provider-wait";
import {
  HOST_ID,
  store,
  queues,
  storage,
  deps,
  sim,
  setUp,
  task,
  queue,
  dispatch,
  launches,
  firstEntry,
  runFor,
} from "./helpers/work-queue-dispatch";

describe("Work queue dispatcher (BIT-203)", () => {
  beforeEach(setUp);

  it("gates work-queue dispatch, umbrella children, and queued delivery on provider availability (#BIT-295)", async () => {
    const limitUntil = sim.tick + 10 * 60 * 1000;
    await store.providerFailover.saveHostProviderOrder(HOST_ID, ["claudeAgent", "codex"], sim.tick);
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID,
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: sim.tick,
    });
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID,
      providerInstanceId: "codex",
      model: "gpt-codex-max",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: sim.tick,
    });
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: "claudeAgent",
      status: "limited",
      untilSource: "parsed",
      until: limitUntil,
      now: sim.tick,
    });

    // 1. Work-queue entry resolved to limited Claude launches on confirmed Codex instead.
    const wqSub = await task("WQSUB");
    const subQueue = await queues.createQueue({
      id: defaultIdGenerator(),
      prompt: "sub",
      createdBy: "test",
      now: sim.tick,
    });
    await queues.addEntry({
      id: defaultIdGenerator(),
      queueId: subQueue.id,
      taskId: wqSub.id,
      lane: wqSub.projectId,
      position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" },
      umbrellaTaskId: null,
      now: sim.tick,
    });
    await queues.transitionQueue(subQueue.id, "active", sim.tick);
    await dispatch();
    expect((await runFor(wqSub.id)).providerInstanceId).toBe("codex");
    expect((await runFor(wqSub.id)).model).toBe("gpt-codex-max");

    // 2. Umbrella child launch substitutes Codex while Codex is free, then skips as blocked when both are limited.
    const parent = await task("UMB");
    const childOne = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child 1" });
    const childTwo = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child 2" });
    await store.saveTaskRunProfile({
      taskId: childOne.id,
      level: "strong",
      touches: ["a/**"],
      parallelSafe: true,
      source: "agent",
      updatedBy: "test",
      now: sim.tick,
    });
    await store.saveTaskRunProfile({
      taskId: childTwo.id,
      level: "strong",
      touches: ["b/**"],
      parallelSafe: true,
      source: "agent",
      updatedBy: "test",
      now: sim.tick,
    });
    await launchTaskInT3(deps, { taskRef: parent.id, workspaceStrategy: "worktree", actor: "test" });
    const parentRun = await store.getAgentRunByTaskId(parent.id);
    if (!parentRun) throw new Error("Expected parent run");
    await store.updateAgentRunGitMetadata(
      parent.id,
      parentRun.id,
      parentRun.threadId,
      { branch: "bitig/UMB-1", headSha: "a".repeat(40), worktreePath: "/tmp/umb", dirty: false },
      ++sim.tick,
    );
    const firstBatch = await startReadyChildrenInT3(deps, { parentTaskRef: parent.id, max: 1, actor: "test" });
    expect(firstBatch.started).toHaveLength(1);
    expect(firstBatch.started[0]).toMatchObject({ providerInstanceId: "codex", model: "gpt-codex-max" });

    // Mark Codex degraded too: every provider at "strong" is now unavailable.
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: "codex",
      status: "degraded",
      untilSource: "default",
      until: limitUntil,
      now: sim.tick,
    });

    // Umbrella child is skipped as blocked instead of throwing.
    const blockedBatch = await startReadyChildrenInT3(deps, { parentTaskRef: parent.id, max: 1, actor: "test" });
    expect(blockedBatch.started).toHaveLength(0);
    const skippedChild = blockedBatch.skipped.find((s) => s.taskId === childTwo.id);
    expect(skippedChild).toMatchObject({ reason: "blocked", providersUnavailable: true });
    expect(skippedChild?.detail).toContain("No provider has a confirmed model available");

    // Work-queue entry moves to waiting with "All providers at limit until HH:MM" (not failed).
    const wqBlocked = await task("WQBLK");
    const blkQueue = await queues.createQueue({
      id: defaultIdGenerator(),
      prompt: "blk",
      createdBy: "test",
      now: sim.tick,
    });
    await queues.addEntry({
      id: defaultIdGenerator(),
      queueId: blkQueue.id,
      taskId: wqBlocked.id,
      lane: wqBlocked.projectId,
      position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" },
      umbrellaTaskId: null,
      now: sim.tick,
    });
    await queues.transitionQueue(blkQueue.id, "active", sim.tick);
    const launchCountBeforeBlocked = launches().length;
    await dispatch();
    const blkEntry = await firstEntry(blkQueue.id);
    expect(blkEntry.state).toBe("waiting");
    expect(blkEntry.waitingReason).toBe(formatAllProvidersAtLimit(new Date(limitUntil).toISOString()));
    expect(launches()).toHaveLength(launchCountBeforeBlocked);

    // 3. Offline queued launch re-checks availability at delivery and stays queued while all providers are limited.
    const queuedTask = await task("QDEL");
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: "codex",
      status: "degraded",
      untilSource: "default",
      until: sim.tick - 1,
      now: sim.tick,
    });
    sim.offline = true;
    const queuedResult = await launchTaskInT3(deps, {
      taskRef: queuedTask.id,
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      actor: "test",
    });
    expect(queuedResult.run.state).toBe("queued");
    // Now Codex hits its limit before the host reconnects.
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: "codex",
      status: "degraded",
      untilSource: "default",
      until: limitUntil,
      now: sim.tick,
    });
    sim.offline = false;
    const countBeforeDelivery = launches().length;
    await dispatchQueuedTaskT3Run(deps, queuedTask.id);
    expect(launches()).toHaveLength(countBeforeDelivery);
    expect((await runFor(queuedTask.id)).state).toBe("queued");

    // Once the health window passes, delivery succeeds without re-queueing.
    sim.tick = limitUntil + 1;
    await dispatchQueuedTaskT3Run(deps, queuedTask.id);
    expect(launches()).toHaveLength(countBeforeDelivery + 1);
    expect((await runFor(queuedTask.id)).state).toBe("working");
  });

  it("classifies launch usage limits via classifyRunStop, records provider_health, and immediately substitutes or waits (#BIT-300)", async () => {
    await store.providerFailover.saveHostProviderOrder(HOST_ID, ["claudeAgent", "codex"], sim.tick);
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID,
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: sim.tick,
    });
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID,
      providerInstanceId: "codex",
      model: "gpt-codex-max",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: sim.tick,
    });

    // Claude fails at launch with a usage limit; dispatcher records Claude limited and retries onto Codex.
    sim.onToolCall = (name, args) => {
      const modelSelection = args.modelSelection as { instanceId?: string } | undefined;
      if (name === "t3_thread_launch" && modelSelection?.instanceId === "claudeAgent") {
        return { isError: true, text: "You've hit your limit · resets 6pm" };
      }
      return undefined;
    };
    const subTask = await task("LSUB");
    const subQueue = await queues.createQueue({
      id: defaultIdGenerator(),
      prompt: "lsub",
      createdBy: "test",
      now: sim.tick,
    });
    await queues.addEntry({
      id: defaultIdGenerator(),
      queueId: subQueue.id,
      taskId: subTask.id,
      lane: subTask.projectId,
      position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" },
      umbrellaTaskId: null,
      now: sim.tick,
    });
    await queues.transitionQueue(subQueue.id, "active", sim.tick);
    await dispatch();

    const subRun = await store.getAgentRunByTaskId(subTask.id);
    expect(subRun?.state).toBe("working");
    expect(subRun?.providerInstanceId).toBe("codex");
    expect(subRun?.model).toBe("gpt-codex-max");
    const health = await store.providerFailover.listActiveProviderHealth(HOST_ID, sim.tick);
    expect(health.map((row) => row.providerInstanceId)).toEqual(["claudeAgent"]);

    // When Codex also fails with a usage limit at launch, the entry waits with "All providers at limit until HH:MM".
    sim.onToolCall = (name) => {
      if (name === "t3_thread_launch") {
        return { isError: true, text: "Codex usage_limit_exceeded; try again in 3h" };
      }
      return undefined;
    };
    const bothTask = await task("LBOTH");
    const bothQueue = await queues.createQueue({
      id: defaultIdGenerator(),
      prompt: "lboth",
      createdBy: "test",
      now: sim.tick,
    });
    await queues.addEntry({
      id: defaultIdGenerator(),
      queueId: bothQueue.id,
      taskId: bothTask.id,
      lane: bothTask.projectId,
      position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" },
      umbrellaTaskId: null,
      now: sim.tick,
    });
    await queues.transitionQueue(bothQueue.id, "active", sim.tick);
    await dispatch();

    const [bothEntry] = await queues.listEntries(bothQueue.id);
    expect(bothEntry?.state).toBe("waiting");
    expect(bothEntry?.waitingReason).toBe("All providers at limit until 15:00");

    // Sign-in expiry classified via classifyRunStop pauses the queue.
    sim.onToolCall = (name) => {
      if (name === "t3_thread_launch") {
        return { isError: true, text: "HTTP 401 unauthorized: token expired" };
      }
      return undefined;
    };
    const signInTask = await task("LAUTH");
    const signInQueue = await queue([signInTask]);
    await dispatch();
    expect((await queues.getQueue(signInQueue.id))?.state).toBe("paused");
  });

  it("protects limited runs from reservation overwrite, keeps paused limited runs out of host cap, and counts active leases (#BIT-300)", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const resumeAt = Date.UTC(2026, 10, 16, 15, 0);
    const pausedTask = await task("PAUSED");
    const initialPaused = await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: pausedTask.id,
      hostId: HOST_ID,
      t3ProjectId: "project-PAUSED",
      threadId: "thread-paused",
      state: "working",
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      startedAt: sim.tick - 60_000,
      updatedAt: sim.tick,
    });
    await store.claimAgentRunFailover(
      initialPaused,
      {
        state: "limited",
        resumeAt: new Date(resumeAt).toISOString(),
        providerHistory: [
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus",
            levelKey: "strong",
            startedAt: new Date(sim.tick - 60_000).toISOString(),
            leftAt: new Date(sim.tick).toISOString(),
            leftReason: "usage_limit",
          },
        ],
      },
      sim.tick,
    );

    // A queue entry created AFTER the paused run started must NOT overwrite the `limited` run.
    sim.tick += 1_000;
    const pausedQueue = await queue([pausedTask]);
    await expect(reserveWorkQueueLaunch(deps, pausedTask.id)).rejects.toBeInstanceOf(WorkQueueHeldError);
    expect((await runFor(pausedTask.id)).threadId).toBe("thread-paused");
    expect((await runFor(pausedTask.id)).state).toBe("limited");

    // Because `pausedTask` is paused (no `leasing: true`), it holds NO host slot — another task
    // on the same host with cap = 1 still launches.
    const siblingTask = await task("FREE");
    const siblingQueue = await queue([siblingTask]);
    await dispatch();
    expect((await runFor(siblingTask.id)).state).toBe("working");
    expect((await firstEntry(siblingQueue.id)).state).toBe("running");
    expect((await firstEntry(pausedQueue.id)).state).toBe("waiting");
    expect((await firstEntry(pausedQueue.id)).waitingReason).toBe("All providers at limit until 15:00");

    // Finish siblingTask, then give pausedTask an active failover continuation lease (`leasing: true` & `resumeAt > now`).
    await store.updateAgentRunState(siblingTask.id, { state: "finished", now: ++sim.tick });
    const pausedRun = await store.getAgentRunByTaskId(pausedTask.id);
    if (!pausedRun) throw new Error("Expected paused run");
    const leaseUntil = sim.tick + 60_000;
    await store.claimAgentRunFailover(
      pausedRun,
      {
        state: "limited",
        resumeAt: new Date(leaseUntil).toISOString(),
        providerHistory: [
          ...(pausedRun.providerHistory ?? []),
          {
            providerInstanceId: "codex",
            model: "gpt-codex-max",
            levelKey: "strong",
            startedAt: new Date(sim.tick).toISOString(),
            leasing: true,
          },
        ],
      },
      sim.tick,
    );

    // While the continuation lease is active, another task on the same cap=1 host cannot reserve the slot.
    const contender = await task("CONTEND");
    await queue([contender]);
    await expect(reserveWorkQueueLaunch(deps, contender.id)).rejects.toBeInstanceOf(WorkQueueCapReachedError);

    // Once the lease expires (`resumeAt <= now`), the slot is free again.
    sim.tick = leaseUntil + 1;
    const reservation = await reserveWorkQueueLaunch(deps, contender.id);
    expect(reservation?.runId).toBeDefined();
    expect((await runFor(contender.id)).hostId).toBe(HOST_ID);
  });
});
