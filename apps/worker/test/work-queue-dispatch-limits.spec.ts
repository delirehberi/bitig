import { beforeEach, describe, expect, it } from "vitest";
import { handBackCompletedChildTask, launchTaskInT3, listT3RunsLive, startReadyChildrenInT3 } from "../src/t3/service";
import { classifyLaunchError, formatAllProvidersAtLimit } from "../src/work-queue/provider-wait";
import {
  HOST_ID,
  NOW,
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
  runFor,
} from "./helpers/work-queue-dispatch";

describe("Work queue dispatcher (BIT-203)", () => {
  beforeEach(setUp);

  it("shows and clears the waiting reason when a running queue entry transitions to limited and resumes (#BIT-300)", async () => {
    const candidate = await task("LIMRUN");
    const queued = await queue([candidate]);
    await dispatch();
    const run = await store.getAgentRunByTaskId(candidate.id);
    if (!run) throw new Error("Expected run");

    const resumeAt = Date.UTC(2026, 10, 16, 16, 30);
    const paused = await store.claimAgentRunFailover(
      run,
      {
        state: "limited",
        resumeAt: new Date(resumeAt).toISOString(),
        providerHistory: [
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus",
            levelKey: "strong",
            startedAt: run.startedAt,
            leftAt: new Date(++sim.tick).toISOString(),
            leftReason: "usage_limit",
          },
        ],
      },
      sim.tick,
    );
    if (!paused) throw new Error("Expected paused run");
    await dispatch();
    const [pausedEntry] = await queues.listEntries(queued.id);
    expect(pausedEntry?.state).toBe("running");
    expect(pausedEntry?.waitingReason).toBe("All providers at limit until 16:30");

    await store.claimAgentRunFailover(paused, { state: "working", resumeAt: null }, ++sim.tick);
    await dispatch();
    const [resumedEntry] = await queues.listEntries(queued.id);
    expect(resumedEntry?.state).toBe("running");
    expect(resumedEntry?.waitingReason).toBeNull();
  });

  it("keeps umbrella waiting when a child fails over or pauses as limited and never hands it back as failed (#BIT-300)", async () => {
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

    const parent = await task("UMBF");
    const childOne = await storage.saveTask({
      projectId: parent.projectId,
      parentId: parent.id,
      title: "child failover",
    });
    const childTwo = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child done" });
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
      { branch: "bitig/UMBF-1", headSha: "a".repeat(40), worktreePath: "/tmp/umbf", dirty: false },
      ++sim.tick,
    );
    const batch = await startReadyChildrenInT3(deps, { parentTaskRef: parent.id, max: 2, actor: "test" });
    expect(batch.started).toHaveLength(2);
    const runOne = await store.getAgentRunByTaskId(childOne.id);
    const runTwo = await store.getAgentRunByTaskId(childTwo.id);
    if (!runOne || !runTwo) throw new Error("Expected child runs");

    // 1. childOne stops on Claude usage limit -> fails over in place to Codex; umbrella must stay waiting_subagent.
    const claudeLimitText = "Claude usage limit reached. This turn is paused until the limit resets in 2h.";
    sim.onToolCall = (name, args) => {
      if (name === "t3_thread_list") {
        return {
          payload: {
            threads: [
              { threadId: parentRun.threadId, status: "idle" },
              { threadId: runOne.threadId, status: "failed" },
              { threadId: runTwo.threadId, status: "running" },
            ],
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === parentRun.threadId) {
        return {
          payload: {
            thread: { id: parentRun.threadId, status: "idle" },
            items: [],
            hasMore: false,
            totalCount: 0,
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === runOne.threadId) {
        return {
          payload: {
            thread: { id: runOne.threadId, status: "failed" },
            items: [{ type: "error", text: claudeLimitText }],
            hasMore: false,
            totalCount: 1,
          },
        };
      }
      return undefined;
    };

    await listT3RunsLive(deps);

    const afterFailover = await runFor(childOne.id);
    expect(afterFailover.state).toBe("working");
    expect(afterFailover.providerInstanceId).toBe("codex");
    expect((await store.listAgentRunChildren(parent.id)).find((c) => c.childTaskId === childOne.id)?.state).toBe(
      "running",
    );
    expect((await runFor(parent.id)).state).toBe("waiting_subagent");
    expect(
      calls.filter((call) => call.name === "t3_thread_send" && call.args.threadId === parentRun.threadId),
    ).toHaveLength(0);

    // 2. Now childOne hits a Codex usage limit too (all providers unavailable) -> pauses as `limited`.
    // Meanwhile childTwo completes. Because childOne is still active (`limited`), the umbrella must NOT be resumed!
    await storage.completeTask(childTwo.id);
    const codexLimitText = "Codex usage_limit_exceeded; try again in 3h";
    sim.onToolCall = (name, args) => {
      if (name === "t3_thread_list") {
        return {
          payload: {
            threads: [
              { threadId: parentRun.threadId, status: "idle" },
              { threadId: runOne.threadId, status: "failed" },
              { threadId: runTwo.threadId, status: "idle" },
            ],
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === parentRun.threadId) {
        return {
          payload: {
            thread: { id: parentRun.threadId, status: "idle" },
            items: [],
            hasMore: false,
            totalCount: 0,
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === runTwo.threadId) {
        return {
          payload: {
            thread: { id: runTwo.threadId, status: "idle" },
            items: [],
            hasMore: false,
            totalCount: 0,
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === runOne.threadId) {
        return {
          payload: {
            thread: { id: runOne.threadId, status: "failed" },
            items: [{ type: "error", text: codexLimitText }],
            hasMore: false,
            totalCount: 1,
          },
        };
      }
      return undefined;
    };

    await listT3RunsLive(deps);
    expect(await handBackCompletedChildTask(deps, childTwo.id)).toBe(0);

    const pausedChild = await runFor(childOne.id);
    expect(pausedChild.state).toBe("limited");
    const children = await store.listAgentRunChildren(parent.id);
    expect(children.find((c) => c.childTaskId === childOne.id)?.state).toBe("running");
    expect(children.find((c) => c.childTaskId === childTwo.id)?.state).toBe("done");
    expect((await runFor(parent.id)).state).toBe("waiting_subagent");
    expect(
      calls.filter((call) => call.name === "t3_thread_send" && call.args.threadId === parentRun.threadId),
    ).toHaveLength(0);
  });

  it("formats provider-wait labels and classifies launch errors without regexes (#BIT-300)", () => {
    expect(formatAllProvidersAtLimit("2026-12-03T15:05:00.000Z")).toBe("All providers at limit until 15:05");
    expect(formatAllProvidersAtLimit(undefined)).toBe("All providers at limit");
    expect(formatAllProvidersAtLimit("not-a-date")).toBe("All providers at limit");
    expect(classifyLaunchError("You've hit your limit · resets 3pm", undefined, new Date(NOW)).class).toBe(
      "usage_limit",
    );
    expect(
      classifyLaunchError(
        "HTTP 401 unauthorized",
        { providerInstanceId: "claudeAgent", model: "claude-opus" },
        new Date(NOW),
      ).class,
    ).toBe("provider_sign_in");
    expect(classifyLaunchError("Some unrelated launch failure", undefined, new Date(NOW)).class).toBe("unknown");
  });
});
