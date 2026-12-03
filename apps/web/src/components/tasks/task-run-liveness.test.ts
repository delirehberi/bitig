import type { AgentRun, AgentRunState, T3ProjectActiveSession } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { POSSIBLY_STUCK_AFTER_MS as DASHBOARD_STUCK_MS } from "../dashboard/dashboard-model";
import {
  POSSIBLY_STUCK_AFTER_MS,
  TASK_RUN_BADGE_LABELS,
  endedRunOnOpenTask,
  isBusyRunState,
  isEndedRunState,
  isPossiblyStuck,
  latestActivityAt,
  runLastActivityAt,
  taskRunBadge,
  threadUpdatedAtFor,
} from "./task-run-liveness";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const FIVE_MIN_AGO = new Date(NOW.getTime() - 5 * 60_000).toISOString();
const TWENTY_MIN_AGO = new Date(NOW.getTime() - 20 * 60_000).toISOString();
const EXACTLY_STUCK = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS).toISOString();
const OVER_STUCK = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS - 1).toISOString();
const TWO_HOURS_AGO = new Date(NOW.getTime() - 2 * 3_600_000).toISOString();

function makeRun(state: AgentRunState, overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000010",
    taskId: "01940000-0000-7000-8000-000000000011",
    t3ProjectId: "t3-proj",
    threadId: "thread-1",
    state,
    startedAt: TWO_HOURS_AGO,
    updatedAt: FIVE_MIN_AGO,
    ...overrides,
  };
}

describe("task-run-liveness", () => {
  it("shares a 30-minute POSSIBLY_STUCK_AFTER_MS constant with the dashboard model", () => {
    expect(POSSIBLY_STUCK_AFTER_MS).toBe(30 * 60 * 1000);
    expect(DASHBOARD_STUCK_MS).toBe(POSSIBLY_STUCK_AFTER_MS);
  });

  it("classifies queued, working, and waiting_subagent as busy states only", () => {
    const busy: AgentRunState[] = ["queued", "working", "waiting_subagent"];
    const notBusy: AgentRunState[] = ["waiting_for_approval", "finished", "failed", "stopped", "offline"];

    for (const state of busy) expect(isBusyRunState(state)).toBe(true);
    for (const state of notBusy) expect(isBusyRunState(state)).toBe(false);
  });

  it("classifies finished, failed, and stopped as ended states only", () => {
    const ended: AgentRunState[] = ["finished", "failed", "stopped"];
    const notEnded: AgentRunState[] = ["queued", "working", "waiting_subagent", "waiting_for_approval", "offline"];

    for (const state of ended) expect(isEndedRunState(state)).toBe(true);
    for (const state of notEnded) expect(isEndedRunState(state)).toBe(false);
  });

  it("detects ended runs on open in-progress tasks only when needsHuman and pendingApproval are unset", () => {
    expect(endedRunOnOpenTask({ status: "in_progress" }, makeRun("finished"))).toBe("finished");
    expect(endedRunOnOpenTask({ status: "in_progress" }, makeRun("failed"))).toBe("failed");
    expect(endedRunOnOpenTask({ status: "in_progress" }, makeRun("stopped"))).toBe("stopped");

    expect(endedRunOnOpenTask({ status: "in_progress", needsHuman: "Need input" }, makeRun("finished"))).toBeUndefined();
    expect(endedRunOnOpenTask({ status: "in_progress", pendingApproval: true }, makeRun("finished"))).toBeUndefined();
    expect(endedRunOnOpenTask({ status: "done" }, makeRun("finished"))).toBeUndefined();
    expect(endedRunOnOpenTask({ status: "todo" }, makeRun("finished"))).toBeUndefined();
    expect(endedRunOnOpenTask({ status: "archived" }, makeRun("finished"))).toBeUndefined();
    expect(endedRunOnOpenTask({ status: "in_progress" }, makeRun("working"))).toBeUndefined();
    expect(endedRunOnOpenTask({ status: "in_progress" }, makeRun("offline"))).toBeUndefined();
    expect(endedRunOnOpenTask({ status: "in_progress" }, null)).toBeUndefined();
  });

  it("matches live session updatedAt by threadId and hostId when present", () => {
    const sessions: T3ProjectActiveSession[] = [
      {
        threadId: "thread-1",
        hostId: "host-a",
        projectId: "proj-1",
        t3ProjectId: "t3-1",
        state: "working",
        updatedAt: TWENTY_MIN_AGO,
      },
      {
        threadId: "thread-1",
        hostId: "host-b",
        projectId: "proj-1",
        t3ProjectId: "t3-1",
        state: "working",
        updatedAt: FIVE_MIN_AGO,
      },
    ];

    expect(threadUpdatedAtFor(makeRun("working", { hostId: "host-b" }), sessions)).toBe(FIVE_MIN_AGO);
    expect(threadUpdatedAtFor(makeRun("working", { hostId: "host-a" }), sessions)).toBe(TWENTY_MIN_AGO);
    expect(threadUpdatedAtFor(makeRun("working", { threadId: "missing" }), sessions)).toBeUndefined();
    expect(threadUpdatedAtFor(null, sessions)).toBeUndefined();
  });

  it("picks the newest parseable timestamp in latestActivityAt and ignores invalid values", () => {
    expect(latestActivityAt([undefined, "not-a-date", TWENTY_MIN_AGO, FIVE_MIN_AGO])).toBe(FIVE_MIN_AGO);
    expect(latestActivityAt([undefined, "invalid"])).toBeUndefined();
  });

  it("uses thread, run, and checkpoint timestamps without letting task edits mask a stuck run", () => {
    const stuckRun = makeRun("working", { updatedAt: OVER_STUCK });
    // Even if the human just edited the task (taskUpdatedAt = FIVE_MIN_AGO), the run's last activity stays OVER_STUCK.
    expect(
      runLastActivityAt({
        run: stuckRun,
        threadUpdatedAt: OVER_STUCK,
        taskUpdatedAt: FIVE_MIN_AGO,
      }),
    ).toBe(OVER_STUCK);

    // A newer live thread updatedAt wins over an older run.updatedAt.
    expect(
      runLastActivityAt({
        run: makeRun("working", { updatedAt: TWENTY_MIN_AGO }),
        threadUpdatedAt: FIVE_MIN_AGO,
        taskUpdatedAt: TWO_HOURS_AGO,
      }),
    ).toBe(FIVE_MIN_AGO);

    // A newer agent checkpoint also counts as live agent activity.
    expect(
      runLastActivityAt({
        run: makeRun("working", { updatedAt: OVER_STUCK }),
        threadUpdatedAt: OVER_STUCK,
        checkpointAt: FIVE_MIN_AGO,
        taskUpdatedAt: TWO_HOURS_AGO,
      }),
    ).toBe(FIVE_MIN_AGO);

    // Falls back to taskUpdatedAt only when no run/thread/checkpoint signal is parseable.
    expect(
      runLastActivityAt({
        run: makeRun("working", { updatedAt: "bad-date" }),
        taskUpdatedAt: TWENTY_MIN_AGO,
      }),
    ).toBe(TWENTY_MIN_AGO);
  });

  it("flags working runs as possibly stuck only strictly past 30 minutes", () => {
    expect(isPossiblyStuck("working", EXACTLY_STUCK, NOW)).toBe(false);
    expect(isPossiblyStuck("working", OVER_STUCK, NOW)).toBe(true);
    expect(isPossiblyStuck("working", FIVE_MIN_AGO, NOW)).toBe(false);
    expect(isPossiblyStuck("working", undefined, NOW)).toBe(false);
    expect(isPossiblyStuck("working", "not-a-date", NOW)).toBe(false);
    expect(isPossiblyStuck("queued", TWO_HOURS_AGO, NOW)).toBe(false);
    expect(isPossiblyStuck("waiting_subagent", TWO_HOURS_AGO, NOW)).toBe(false);
  });

  it("maps every run state to the expected TaskRunBadge", () => {
    expect(
      taskRunBadge({
        run: makeRun("working", { updatedAt: TWENTY_MIN_AGO }),
        threadUpdatedAt: FIVE_MIN_AGO,
        taskUpdatedAt: TWO_HOURS_AGO,
        now: NOW,
      }),
    ).toEqual({ kind: "working", lastActivityAt: FIVE_MIN_AGO, runId: makeRun("working").id });

    expect(
      taskRunBadge({
        run: makeRun("working", { updatedAt: OVER_STUCK }),
        threadUpdatedAt: OVER_STUCK,
        taskUpdatedAt: FIVE_MIN_AGO,
        now: NOW,
      }),
    ).toEqual({ kind: "possibly_stuck", lastActivityAt: OVER_STUCK, runId: makeRun("working").id });

    expect(
      taskRunBadge({
        run: makeRun("queued", { updatedAt: TWO_HOURS_AGO }),
        taskUpdatedAt: TWO_HOURS_AGO,
        now: NOW,
      })?.kind,
    ).toBe("working");

    expect(
      taskRunBadge({
        run: makeRun("waiting_subagent", { updatedAt: TWO_HOURS_AGO }),
        taskUpdatedAt: TWO_HOURS_AGO,
        now: NOW,
      })?.kind,
    ).toBe("working");

    expect(
      taskRunBadge({
        run: makeRun("waiting_for_approval", { updatedAt: FIVE_MIN_AGO }),
        taskUpdatedAt: TWO_HOURS_AGO,
        now: NOW,
      }),
    ).toEqual({ kind: "waiting_for_you", lastActivityAt: FIVE_MIN_AGO });

    expect(
      taskRunBadge({
        run: makeRun("failed", { updatedAt: TWENTY_MIN_AGO }),
        taskUpdatedAt: TWO_HOURS_AGO,
        now: NOW,
      }),
    ).toEqual({ kind: "failed", lastActivityAt: TWENTY_MIN_AGO });

    expect(
      taskRunBadge({
        run: makeRun("stopped", { updatedAt: TWENTY_MIN_AGO }),
        taskUpdatedAt: TWO_HOURS_AGO,
        now: NOW,
      }),
    ).toEqual({ kind: "stopped", lastActivityAt: TWENTY_MIN_AGO });

    // A finished run on an open in_progress task without needsHuman shows "turn ended" with run.updatedAt and a safe link.
    expect(
      taskRunBadge({
        run: makeRun("finished", {
          updatedAt: TWENTY_MIN_AGO,
          link: " <https://t3.example.test/threads/1> ",
        }),
        threadUpdatedAt: FIVE_MIN_AGO,
        taskUpdatedAt: FIVE_MIN_AGO,
        taskStatus: "in_progress",
        now: NOW,
      }),
    ).toEqual({
      kind: "turn_ended",
      lastActivityAt: TWENTY_MIN_AGO,
      threadLink: "https://t3.example.test/threads/1",
    });

    // Unsafe or missing thread links are omitted while keeping the turn_ended badge.
    expect(
      taskRunBadge({
        run: makeRun("finished", { updatedAt: TWENTY_MIN_AGO, link: "javascript:alert(1)" }),
        taskUpdatedAt: FIVE_MIN_AGO,
        taskStatus: "in_progress",
        now: NOW,
      }),
    ).toEqual({ kind: "turn_ended", lastActivityAt: TWENTY_MIN_AGO });

    // Hidden when needsHuman is set, task is not in_progress, pendingApproval is set, or status is unknown.
    expect(
      taskRunBadge({
        run: makeRun("finished"),
        taskUpdatedAt: FIVE_MIN_AGO,
        taskStatus: "in_progress",
        taskNeedsHuman: "Please review",
        now: NOW,
      }),
    ).toBeUndefined();
    expect(
      taskRunBadge({
        run: makeRun("finished"),
        taskUpdatedAt: FIVE_MIN_AGO,
        taskStatus: "done",
        now: NOW,
      }),
    ).toBeUndefined();
    expect(
      taskRunBadge({
        run: makeRun("finished"),
        taskUpdatedAt: FIVE_MIN_AGO,
        taskStatus: "todo",
        now: NOW,
      }),
    ).toBeUndefined();
    expect(
      taskRunBadge({
        run: makeRun("finished"),
        taskUpdatedAt: FIVE_MIN_AGO,
        taskStatus: "in_progress",
        taskPendingApproval: true,
        now: NOW,
      }),
    ).toBeUndefined();
    expect(taskRunBadge({ run: makeRun("finished"), taskUpdatedAt: FIVE_MIN_AGO, now: NOW })).toBeUndefined();

    expect(taskRunBadge({ run: makeRun("offline"), taskUpdatedAt: FIVE_MIN_AGO, now: NOW })).toBeUndefined();
    expect(taskRunBadge({ run: null, taskUpdatedAt: FIVE_MIN_AGO, now: NOW })).toBeUndefined();

    expect(TASK_RUN_BADGE_LABELS).toEqual({
      working: "working",
      failover_active: "on fallback provider",
      retrying: "retrying",
      paused_limit: "paused at limit",
      paused: "paused",
      possibly_stuck: "possibly stuck",
      waiting_for_you: "waiting for you",
      turn_ended: "turn ended",
      failed: "failed",
      stopped: "stopped",
    });
  });

  it("shows failover, retrying, and paused-at-limit badges in local time (#BIT-301)", () => {
    const localNoon = new Date(2026, 10, 30, 12, 0, 0, 0);
    const localThreePm = new Date(2026, 10, 30, 15, 0, 0, 0);
    const fiveMinBeforeNoon = new Date(localNoon.getTime() - 5 * 60_000).toISOString();

    // Active run that failed over from Claude to Codex
    const failoverRun = makeRun("working", {
      providerInstanceId: "codex",
      model: "gpt-5.4",
      updatedAt: fiveMinBeforeNoon,
      providerHistory: [
        {
          providerInstanceId: "claudeAgent",
          model: "claude-opus-4-7",
          levelKey: "strong",
          startedAt: TWO_HOURS_AGO,
          leftAt: TWENTY_MIN_AGO,
          leftReason: "usage_limit",
        },
        {
          providerInstanceId: "codex",
          model: "gpt-5.4",
          levelKey: "strong",
          startedAt: TWENTY_MIN_AGO,
        },
      ],
    });
    expect(
      taskRunBadge({
        run: failoverRun,
        taskUpdatedAt: TWO_HOURS_AGO,
        now: localNoon,
      }),
    ).toMatchObject({
      kind: "failover_active",
      label: "On GPT Codex (Claude at limit)",
      lastActivityAt: fiveMinBeforeNoon,
    });

    // Possibly stuck still takes precedence over failover_active when silent > 30 minutes
    expect(
      taskRunBadge({
        run: { ...failoverRun, updatedAt: OVER_STUCK },
        taskUpdatedAt: TWO_HOURS_AGO,
        now: NOW,
      }),
    ).toEqual({ kind: "possibly_stuck", lastActivityAt: OVER_STUCK, runId: makeRun("working").id });

    // Limited run waiting for same-provider transient retry
    const retryingRun = makeRun("limited", {
      providerInstanceId: "claudeAgent",
      model: "claude-opus-4-7",
      resumeAt: new Date(localNoon.getTime() + 60_000).toISOString(),
      providerHistory: [
        {
          providerInstanceId: "claudeAgent",
          model: "claude-opus-4-7",
          startedAt: TWO_HOURS_AGO,
          retriedAt: fiveMinBeforeNoon,
        },
      ],
    });
    expect(
      taskRunBadge({
        run: retryingRun,
        taskUpdatedAt: TWO_HOURS_AGO,
        now: localNoon,
      }),
    ).toMatchObject({
      kind: "retrying",
      label: "Retrying after network error",
      lastActivityAt: undefined,
    });

    // Paused run waiting until local 15:00 when all providers are at limit
    const pausedRun = makeRun("limited", {
      providerInstanceId: "claudeAgent",
      model: "claude-opus-4-7",
      resumeAt: localThreePm.toISOString(),
      providerHistory: [
        {
          providerInstanceId: "claudeAgent",
          model: "claude-opus-4-7",
          startedAt: TWO_HOURS_AGO,
          leftAt: fiveMinBeforeNoon,
          leftReason: "usage_limit",
        },
      ],
    });
    expect(
      taskRunBadge({
        run: pausedRun,
        taskUpdatedAt: TWO_HOURS_AGO,
        now: localNoon,
      }),
    ).toMatchObject({
      kind: "paused_limit",
      label: "Paused until 15:00, all providers at limit",
      lastActivityAt: undefined,
    });
  });

  it("shows a person's pause on the card: stopping while the turn runs, paused once it has ended (BIT-287)", () => {
    expect(taskRunBadge({ run: makeRun("working", { pauseRequested: true }), taskUpdatedAt: FIVE_MIN_AGO, now: NOW })).toMatchObject({
      kind: "paused",
      label: "Stopping after current step",
    });
    expect(taskRunBadge({ run: makeRun("finished", { pauseRequested: true }), taskUpdatedAt: FIVE_MIN_AGO, now: NOW })).toMatchObject({
      kind: "paused",
      label: "Paused",
    });
  });
});
