import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator } from "@bitig/core";
import { launchTaskInT3 } from "../src/t3/service";
import { shouldDispatchWorkQueuesAfter } from "../src/background";
import { hasWorkQueuesNeedingDispatch, reserveWorkQueueLaunch } from "../src/work-queue/dispatcher";
import {
  HOST_ID,
  SECOND_HOST_ID,
  store,
  queues,
  storage,
  deps,
  calls,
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

  it("waits on provider health instead of holding a host, only waiting when every provider at the level is unavailable (#BIT-300)", async () => {
    const limitUntil = Date.UTC(2026, 10, 16, 18, 0);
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

    // Claude limited on HOST_ID does NOT hold HOST_ID: another task launches on Codex instead.
    const sameHost = await task("SUB");
    const subQueue = await queues.createQueue({
      id: defaultIdGenerator(),
      prompt: "sub",
      createdBy: "test",
      now: sim.tick,
    });
    await queues.addEntry({
      id: defaultIdGenerator(),
      queueId: subQueue.id,
      taskId: sameHost.id,
      lane: sameHost.projectId,
      position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" },
      umbrellaTaskId: null,
      now: sim.tick,
    });
    await queues.transitionQueue(subQueue.id, "active", sim.tick);
    await dispatch();
    expect((await store.getAgentRunByTaskId(sameHost.id))?.providerInstanceId).toBe("codex");
    expect((await store.getAgentRunByTaskId(sameHost.id))?.model).toBe("gpt-codex-max");

    // Once Codex is also unavailable on HOST_ID, entries on HOST_ID wait with "All providers at limit until HH:MM",
    // while another host remains unaffected.
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: "codex",
      status: "limited",
      untilSource: "parsed",
      until: limitUntil,
      now: sim.tick,
    });
    const blocked = await task("HELD");
    const heldQueue = await queues.createQueue({
      id: defaultIdGenerator(),
      prompt: "held",
      createdBy: "test",
      now: sim.tick,
    });
    await queues.addEntry({
      id: defaultIdGenerator(),
      queueId: heldQueue.id,
      taskId: blocked.id,
      lane: blocked.projectId,
      position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" },
      umbrellaTaskId: null,
      now: sim.tick,
    });
    await queues.transitionQueue(heldQueue.id, "active", sim.tick);

    await host(SECOND_HOST_ID);
    const otherHost = await task("FREE", SECOND_HOST_ID);
    await queue([otherHost]);

    await dispatch();
    expect(launches()).toHaveLength(2);
    expect((await queues.listEntries(heldQueue.id))[0]?.state).toBe("waiting");
    expect((await queues.listEntries(heldQueue.id))[0]?.waitingReason).toBe("All providers at limit until 18:00");
    expect(await store.getAgentRunByTaskId(blocked.id)).toBeUndefined();
    expect((await store.getAgentRunByTaskId(otherHost.id))?.state).toBe("working");
  });

  it("pauses only an umbrella lane needing human help", async () => {
    const parent = await task("UMB");
    const child = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child" });
    const other = await task("OTHER");
    await queue([child], parent.id);
    await queue([other]);
    await storage.updateTask(parent.id, { needsHuman: "merge conflict" });
    await dispatch();
    expect(launches()).toHaveLength(1);
    expect(await store.getAgentRunByTaskId(parent.id)).toBeUndefined();
  });

  it("cancels running work without deleting branches and detaches never-started children", async () => {
    const running = await task("RUN");
    const queued = await queue([running]);
    await dispatch();
    await queues.transitionQueue(queued.id, "cancelled", ++sim.tick);
    await dispatch();
    expect((await store.getAgentRunByTaskId(running.id))?.state).toBe("stopped");
    expect((await queues.listEntries(queued.id))[0]?.state).toBe("cancelled");
    expect(calls.some((call) => call.name === "t3_thread_interrupt")).toBe(true);
    expect(calls.some((call) => /delete|remove/.test(call.name))).toBe(false);
    const parent = await task("UMB");
    const child = await storage.saveTask({ projectId: parent.projectId, title: "child", parentId: parent.id });
    const untouched = await queue([child], parent.id);
    await queues.transitionQueue(untouched.id, "cancelled", ++sim.tick);
    await dispatch();
    expect((await storage.getTask(child.id))?.parentId).toBeUndefined();
  });

  it("recovers a slot reserved before a Worker interruption", async () => {
    const candidate = await task("REC");
    await queue([candidate]);
    const reservation = await reserveWorkQueueLaunch(deps, candidate.id);
    await dispatch();
    expect((await store.getAgentRunByTaskId(candidate.id))?.id).toBe(reservation?.runId);
    expect(launches()).toHaveLength(1);
  });

  it("stops a running queue umbrella after a REST cancel already closed every entry", async () => {
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const second = await storage.saveTask({ projectId: parent.projectId, title: "second", parentId: parent.id });
    const queued = await queue([first, second], parent.id);
    await dispatch();
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("working");
    // The REST cancel route cancels unstarted entries itself and leaves running work to the dispatcher.
    await queues.transitionQueue(queued.id, "cancelled", ++sim.tick);
    for (const entry of await queues.listEntries(queued.id)) {
      await queues.transitionEntry(entry.id, { to: "cancelled", waitingReason: "Queue cancelled", now: sim.tick });
    }
    expect(await hasWorkQueuesNeedingDispatch({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID })).toBe(true);
    await dispatch();
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("stopped");
    expect(await hasWorkQueuesNeedingDispatch({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID })).toBe(false);
  });

  it("releases a stale reservation so it no longer holds the host slot", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const abandoned = await task("ABN");
    const abandonedQueue = await queue([abandoned]);
    await reserveWorkQueueLaunch(deps, abandoned.id);
    const [entry] = await queues.listEntries(abandonedQueue.id);
    if (!entry) throw new Error("Expected an entry");
    await queues.transitionEntry(entry.id, { to: "skipped", waitingReason: "Skipped by a person", now: sim.tick });
    const next = await task("NEXT");
    await queue([next]);
    await dispatch();
    expect(launches()).toHaveLength(0);
    sim.tick += 11 * 60 * 1000;
    await dispatch();
    expect((await store.getAgentRunByTaskId(abandoned.id))?.state).toBe("failed");
    expect(launches()).toHaveLength(1);
    expect((await store.getAgentRunByTaskId(next.id))?.state).toBe("working");
  });

  it("dispatches after mutating, successful API and MCP requests only", () => {
    expect(shouldDispatchWorkQueuesAfter("POST", "/api/work-queue", 201)).toBe(true);
    expect(shouldDispatchWorkQueuesAfter("POST", "/mcp", 200)).toBe(true);
    expect(shouldDispatchWorkQueuesAfter("GET", "/api/work-queues", 200)).toBe(false);
    expect(shouldDispatchWorkQueuesAfter("POST", "/api/work-queue", 409)).toBe(false);
    expect(shouldDispatchWorkQueuesAfter("POST", "/f/form", 200)).toBe(false);
  });

  it("honours queue gates even when a caller launches directly", async () => {
    const candidate = await task("DIRECT");
    const queued = await queue([candidate]);
    await queues.transitionQueue(queued.id, "paused", ++sim.tick);
    await expect(launchTaskInT3(deps, { taskRef: candidate.id })).rejects.toThrow("paused");
    expect(launches()).toHaveLength(0);
  });

  it("marks a running queue entry Waiting on you when a run has a pending interactive question, and clears it on resume (#BIT-255)", async () => {
    const candidate = await task("ASK");
    const queued = await queue([candidate]);
    await dispatch();

    // T3 asks an interactive question and sync sets needsHuman + waiting_for_approval.
    await store.updateAgentRunState(candidate.id, { state: "waiting_for_approval", now: ++sim.tick });
    await storage.updateTask(candidate.id, { needsHuman: "Scope: Include migration?" }, { actor: "bitig" });
    await dispatch();

    const [waitingEntry] = await queues.listEntries(queued.id);
    expect(waitingEntry?.state).toBe("running");
    expect(waitingEntry?.waitingReason).toBe("Waiting on you: Scope: Include migration?");

    // Answering in Bitig clears needsHuman and resumes working.
    await store.updateAgentRunState(candidate.id, { state: "working", now: ++sim.tick });
    await storage.updateTask(candidate.id, { needsHuman: null }, { actor: "you" });
    await dispatch();

    const [resumedEntry] = await queues.listEntries(queued.id);
    expect(resumedEntry?.state).toBe("running");
    expect(resumedEntry?.waitingReason).toBeNull();
  });
});
