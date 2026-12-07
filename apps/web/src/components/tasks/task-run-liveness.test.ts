import type { AgentRunState, T3ProjectActiveSession } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { POSSIBLY_STUCK_AFTER_MS as DASHBOARD_STUCK_MS } from "../dashboard/dashboard-model";
import {
  POSSIBLY_STUCK_AFTER_MS,
  endedRunOnOpenTask,
  isBusyRunState,
  isEndedRunState,
  isPossiblyStuck,
  latestActivityAt,
  runLastActivityAt,
  threadUpdatedAtFor,
} from "./task-run-liveness";
import {
  EXACTLY_STUCK,
  FIVE_MIN_AGO,
  NOW,
  OVER_STUCK,
  TWENTY_MIN_AGO,
  TWO_HOURS_AGO,
  makeRun,
} from "./task-run-liveness-fixtures";

describe("task-run-liveness", () => {
  it("shares the 10-minute idle detector default with the dashboard model", () => {
    expect(POSSIBLY_STUCK_AFTER_MS).toBe(10 * 60 * 1000);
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

    expect(
      endedRunOnOpenTask({ status: "in_progress", needsHuman: "Need input" }, makeRun("finished")),
    ).toBeUndefined();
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
});
