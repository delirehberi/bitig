import { describe, expect, it } from "vitest";
import { TASK_RUN_BADGE_LABELS, taskRunBadge } from "./task-run-liveness";
import { FIVE_MIN_AGO, NOW, OVER_STUCK, TWENTY_MIN_AGO, TWO_HOURS_AGO, makeRun } from "./task-run-liveness-fixtures";

describe("task-run-liveness badges", () => {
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
    expect(
      taskRunBadge({ run: makeRun("working", { pauseRequested: true }), taskUpdatedAt: FIVE_MIN_AGO, now: NOW }),
    ).toMatchObject({
      kind: "paused",
      label: "Stopping after current step",
    });
    expect(
      taskRunBadge({ run: makeRun("finished", { pauseRequested: true }), taskUpdatedAt: FIVE_MIN_AGO, now: NOW }),
    ).toMatchObject({
      kind: "paused",
      label: "Paused",
    });
  });
});
