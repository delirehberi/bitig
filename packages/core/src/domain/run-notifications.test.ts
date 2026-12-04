import { describe, expect, it } from "vitest";
import {
  AGENT_RUN_STATES,
  DEFAULT_RUN_NOTIFICATION_LEVEL,
  RUN_NOTIFICATION_LEVELS,
  describeRunMilestone,
  isRunNotificationLevel,
  resolveRunNotificationLevel,
  shouldNotifyBatchFinished,
  shouldNotifyRunMilestone,
  shouldNotifyRunState,
  shouldNotifyTaskEvent,
  type AgentRunState,
  type RunMilestoneDetail,
  type RunNotificationLevel,
} from "../index";

const REQ_ID = "00000000-0000-7000-8000-000000000001";
const APPROVAL_ID = "00000000-0000-7000-8000-000000000002";
const CHECKPOINT_ID = "00000000-0000-7000-8000-000000000003";

/** Representative sample covering every RunMilestoneDetail kind and relevant sub-states. */
const ALL_MILESTONE_SAMPLES: readonly {
  readonly name: string;
  readonly detail: RunMilestoneDetail;
  readonly expectedInBlockedOnly: boolean;
}[] = [
  {
    name: "blocked (plain)",
    detail: { kind: "blocked", reason: "Waiting on API key" },
    expectedInBlockedOnly: true,
  },
  {
    name: "blocked (pending approval)",
    detail: {
      kind: "blocked",
      reason: "Needs approval before deploy",
      approval: {
        id: APPROVAL_ID,
        action: "deploy",
        reason: "Deploy to prod",
        gate: "run_commands",
      },
    },
    expectedInBlockedOnly: true,
  },
  {
    name: "blocked (approved)",
    detail: {
      kind: "blocked",
      reason: "Needs approval before deploy",
      approval: {
        id: APPROVAL_ID,
        action: "deploy",
        reason: "Deploy to prod",
        gate: "run_commands",
        decision: {
          outcome: "approved",
          actor: "Emre",
        },
      },
    },
    expectedInBlockedOnly: false,
  },
  {
    name: "blocked (rejected)",
    detail: {
      kind: "blocked",
      reason: "Needs approval before deploy",
      approval: {
        id: APPROVAL_ID,
        action: "deploy",
        reason: "Deploy to prod",
        gate: "run_commands",
        decision: {
          outcome: "rejected",
          actor: "Emre",
        },
      },
    },
    expectedInBlockedOnly: false,
  },
  {
    name: "question",
    detail: { kind: "question", question: "Should we drop legacy rows?" },
    expectedInBlockedOnly: true,
  },
  {
    name: "stuck",
    detail: { kind: "stuck", reason: "idle", summary: "No activity for 12m", lines: ["waiting..."] },
    expectedInBlockedOnly: true,
  },
  {
    name: "run_summary (failed)",
    detail: { kind: "run_summary", state: "failed", elapsedMs: 12_000 },
    expectedInBlockedOnly: true,
  },
  {
    name: "run_summary (finished)",
    detail: {
      kind: "run_summary",
      state: "finished",
      elapsedMs: 42_000,
      diffStat: { filesChanged: 3, insertions: 40, deletions: 5 },
      branch: "bitig/BIT-290",
    },
    expectedInBlockedOnly: false,
  },
  {
    name: "run_summary (stopped)",
    detail: { kind: "run_summary", state: "stopped", elapsedMs: 5_000 },
    expectedInBlockedOnly: false,
  },
  {
    name: "plan_set",
    detail: { kind: "plan_set", steps: ["Design", "Build"] },
    expectedInBlockedOnly: false,
  },
  {
    name: "plan_changed",
    detail: { kind: "plan_changed", steps: ["Design", "Build", "Verify"] },
    expectedInBlockedOnly: false,
  },
  {
    name: "step_done",
    detail: { kind: "step_done", index: 1, total: 3, text: "Design" },
    expectedInBlockedOnly: false,
  },
  {
    name: "step_done (skipped)",
    detail: { kind: "step_done", index: 2, total: 3, text: "Build", skipped: true, note: "Already done" },
    expectedInBlockedOnly: false,
  },
  {
    name: "checks_result (passed)",
    detail: { kind: "checks_result", command: "make test", status: "passed", summary: "10 passed" },
    expectedInBlockedOnly: false,
  },
  {
    name: "checks_result (failed)",
    detail: { kind: "checks_result", command: "make test", status: "failed", summary: "1 failed" },
    expectedInBlockedOnly: false,
  },
  {
    name: "checkpoint",
    detail: {
      kind: "checkpoint",
      checkpointId: CHECKPOINT_ID,
      stepIndex: 1,
      status: "IN_PROGRESS",
      summary: "Schema added",
    },
    expectedInBlockedOnly: false,
  },
  {
    name: "steered",
    detail: { kind: "steered", requestId: REQ_ID, actor: "Emre", text: "Focus on tests first" },
    expectedInBlockedOnly: false,
  },
  {
    name: "pause_requested",
    detail: { kind: "pause_requested", requestId: REQ_ID, actor: "Emre" },
    expectedInBlockedOnly: false,
  },
  {
    name: "resumed",
    detail: { kind: "resumed", requestId: REQ_ID, actor: "Emre" },
    expectedInBlockedOnly: false,
  },
  {
    name: "stopped",
    detail: { kind: "stopped", requestId: REQ_ID, actor: "Emre" },
    expectedInBlockedOnly: false,
  },
];

describe("run-notifications (#BIT-290)", () => {
  it("recognizes valid notification levels", () => {
    for (const level of RUN_NOTIFICATION_LEVELS) {
      expect(isRunNotificationLevel(level)).toBe(true);
    }
    expect(isRunNotificationLevel("all")).toBe(false);
    expect(isRunNotificationLevel(undefined)).toBe(false);
    expect(isRunNotificationLevel(null)).toBe(false);
  });

  it("resolves task override > project default > system default", () => {
    expect(resolveRunNotificationLevel(undefined, undefined)).toBe(DEFAULT_RUN_NOTIFICATION_LEVEL);
    expect(resolveRunNotificationLevel(null, null)).toBe("blocked_only");
    expect(resolveRunNotificationLevel("milestones", undefined)).toBe("milestones");
    expect(resolveRunNotificationLevel("silent", null)).toBe("silent");
    expect(resolveRunNotificationLevel("milestones", "silent")).toBe("silent");
    expect(resolveRunNotificationLevel("silent", "milestones")).toBe("milestones");
    expect(resolveRunNotificationLevel(undefined, "milestones")).toBe("milestones");
  });

  it("filters every milestone kind accurately per notification level", () => {
    const byLevel = (level: RunNotificationLevel): string[] =>
      ALL_MILESTONE_SAMPLES.filter((sample) => shouldNotifyRunMilestone(level, sample.detail)).map(
        (sample) => sample.name,
      );

    expect(byLevel("silent")).toEqual([]);
    expect(byLevel("blocked_only")).toEqual(
      ALL_MILESTONE_SAMPLES.filter((sample) => sample.expectedInBlockedOnly).map((sample) => sample.name),
    );
    expect(byLevel("blocked_only")).toEqual([
      "blocked (plain)",
      "blocked (pending approval)",
      "question",
      "stuck",
      "run_summary (failed)",
    ]);
    expect(byLevel("milestones")).toEqual(ALL_MILESTONE_SAMPLES.map((sample) => sample.name));
  });

  it("filters agent run states accurately per notification level", () => {
    const statesFor = (level: RunNotificationLevel): AgentRunState[] =>
      AGENT_RUN_STATES.filter((state) => shouldNotifyRunState(level, state));

    expect(statesFor("silent")).toEqual([]);
    expect(statesFor("blocked_only")).toEqual(["waiting_for_approval", "failed"]);
    expect(statesFor("milestones")).toEqual(["waiting_for_approval", "finished", "failed", "stopped"]);
  });

  it("filters batch completion and task events per notification level", () => {
    expect(shouldNotifyBatchFinished("silent")).toBe(false);
    expect(shouldNotifyBatchFinished("blocked_only")).toBe(false);
    expect(shouldNotifyBatchFinished("milestones")).toBe(true);

    expect(shouldNotifyTaskEvent("silent")).toBe(false);
    expect(shouldNotifyTaskEvent("blocked_only")).toBe(true);
    expect(shouldNotifyTaskEvent("milestones")).toBe(true);
  });

  it("produces non-empty notification copy for every milestone kind", () => {
    for (const sample of ALL_MILESTONE_SAMPLES) {
      const copy = describeRunMilestone(sample.detail);
      expect(copy.titleSuffix.trim().length).toBeGreaterThan(0);
      expect(copy.body.trim().length).toBeGreaterThan(0);
    }
  });
});
