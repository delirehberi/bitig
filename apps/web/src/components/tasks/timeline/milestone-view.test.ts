import type { RunMilestoneDetail, RunMilestoneKind } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { milestoneView } from "./milestone-view";

const REQUEST_ID = "01940000-0000-7000-8000-000000000002";

type Case = [RunMilestoneDetail, string, readonly string[]];

const CASES: Readonly<Record<RunMilestoneKind, Case>> = {
  stuck: [
    { kind: "stuck", reason: "idle", summary: "No T3 events", lines: ["Last event: yesterday"] },
    "Possibly stuck · No T3 events",
    ["Last event: yesterday"],
  ],
  steered: [
    { kind: "steered", requestId: REQUEST_ID, actor: "Emre", text: "Skip item 6\nkeep the hook" },
    "Steered by Emre · Skip item 6",
    ["Skip item 6\nkeep the hook"],
  ],
  pause_requested: [
    { kind: "pause_requested", requestId: REQUEST_ID, actor: "Emre" },
    "Stop after current step requested by Emre",
    [],
  ],
  resumed: [{ kind: "resumed", requestId: REQUEST_ID, actor: "Emre" }, "Resumed by Emre", []],
  stopped: [{ kind: "stopped", requestId: REQUEST_ID, actor: "Emre" }, "Stopped by Emre", []],
  plan_set: [{ kind: "plan_set", steps: ["Read", "Write"] }, "Plan set · 2 steps", ["1. Read", "2. Write"]],
  plan_changed: [{ kind: "plan_changed", steps: ["Read"] }, "Plan changed · 1 step", ["1. Read"]],
  step_done: [
    { kind: "step_done", index: 2, total: 5, text: "Write", skipped: true, note: "not needed" },
    "Step 2/5 skipped · Write",
    ["not needed"],
  ],
  checks_result: [
    { kind: "checks_result", command: "make check", status: "passed", summary: "640 passed" },
    "make check · 640 passed",
    ["640 passed"],
  ],
  blocked: [
    { kind: "blocked", reason: "Need a token\nfor production" },
    "Blocked · Need a token",
    ["Need a token\nfor production"],
  ],
  question: [{ kind: "question", question: "Ship it?" }, "Question · Ship it?", ["Ship it?"]],
  checkpoint: [
    {
      kind: "checkpoint",
      checkpointId: "01940000-0000-7000-8000-000000000001",
      stepIndex: 3,
      status: "IN_PROGRESS",
      summary: "Halfway",
    },
    "Checkpoint · Halfway",
    ["Step index 3 · IN_PROGRESS", "Halfway"],
  ],
  turn_nudge: [
    {
      kind: "turn_nudge",
      phase: "nudged",
      progressKey: "abc123",
      turnCompletedAt: "2026-01-01T00:00:00.000Z",
    },
    "Turn reminder sent",
    ["Turn ended at 2026-01-01T00:00:00.000Z"],
  ],
  run_summary: [
    {
      kind: "run_summary",
      state: "finished",
      elapsedMs: 125_000,
      diffStat: { filesChanged: 4, insertions: 120, deletions: 30 },
      branch: "bitig/BIT-285",
      headSha: "a".repeat(40),
      changedPaths: ["README.md"],
    },
    "Run finished · 4 files +120 −30 · 2m 05s",
    ["Branch bitig/BIT-285", "Commit aaaaaaaaaaaa", "README.md"],
  ],
};

describe("milestone renderers (BIT-285)", () => {
  it.each(Object.values(CASES))("renders $0.kind as one line with its details", (detail, line, more) => {
    expect(milestoneView(detail)).toMatchObject({ line, more });
  });

  it("shows an approval request, then who answered it and their note (BIT-288)", () => {
    const approval = {
      id: REQUEST_ID,
      gate: "delete_files" as const,
      action: "Delete useStickToBottom.ts",
      reason: "Unused",
    };
    expect(milestoneView({ kind: "blocked", reason: "Approval needed", approval })).toMatchObject({
      line: "Approval needed · Delete useStickToBottom.ts",
      more: ["Why: Unused", "Gate: delete_files"],
    });
    const rejected = { ...approval, decision: { outcome: "rejected" as const, actor: "Emre", note: "Keep it" } };
    expect(milestoneView({ kind: "blocked", reason: "Approval needed", approval: rejected })).toMatchObject({
      line: "Rejected by Emre · Delete useStickToBottom.ts",
      more: ["Why: Unused", "Gate: delete_files", "Note: Keep it"],
    });
  });

  it("says a check failed even when the summary only holds counts", () => {
    expect(
      milestoneView({ kind: "checks_result", command: "make test", status: "failed", summary: "2 of 640" }).line,
    ).toBe("make test failed · 2 of 640");
    expect(milestoneView({ kind: "checks_result", command: "make test", status: "failed" }).line).toBe(
      "make test failed",
    );
  });
});
