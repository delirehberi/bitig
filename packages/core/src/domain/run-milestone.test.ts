import { describe, expect, it } from "vitest";
import { planMilestones, runMilestoneKey } from "./run-milestone";
import type { ChecklistItem } from "./types";

const FIRST: ChecklistItem = { text: "a", done: false };
const SECOND: ChecklistItem = { text: "b", done: false };
const PLAN: readonly ChecklistItem[] = [FIRST, SECOND];

describe("planMilestones (#BIT-285)", () => {
  it("records a newly written plan", () => {
    expect(planMilestones(undefined, PLAN)).toEqual([{ kind: "plan_set", steps: ["a", "b"] }]);
  });

  it("records only the step that became done, and nothing for a step merely started", () => {
    const started = [{ text: "a", done: false, startedAt: "2026-01-01T00:00:00.000Z" }, SECOND];
    expect(planMilestones(PLAN, started)).toEqual([]);
    const done = [{ text: "a", done: true }, SECOND];
    expect(planMilestones(started, done)).toEqual([{ kind: "step_done", index: 1, total: 2, text: "a" }]);
    expect(planMilestones(done, done)).toEqual([]);
  });

  it("marks a skipped step with its note", () => {
    const skipped = [FIRST, { text: "b", done: true }];
    expect(planMilestones(PLAN, skipped, { index: 1, note: "not needed" })).toEqual([
      { kind: "step_done", index: 2, total: 2, text: "b", skipped: true, note: "not needed" },
    ]);
  });

  it("records a reshaped plan", () => {
    expect(planMilestones(PLAN, [...PLAN, { text: "c", done: false }])).toEqual([
      { kind: "plan_changed", steps: ["a", "b", "c"] },
    ]);
  });

  it("records nothing when the plan is cleared", () => {
    expect(planMilestones(PLAN, undefined)).toEqual([]);
  });
});

describe("runMilestoneKey", () => {
  it("keeps one stuck key per reason regardless of subsequent evidence", () => {
    const stuck = { kind: "stuck" as const, reason: "idle" as const, summary: "No events", lines: [] };
    expect(runMilestoneKey(stuck)).toBe(runMilestoneKey({ ...stuck, lines: ["Later observation"] }));
    expect(runMilestoneKey(stuck)).not.toBe(runMilestoneKey({ ...stuck, reason: "edit_loop" }));
  });
  it("replaces a re-run of the same check but keeps different commands apart", () => {
    const failed = runMilestoneKey({ kind: "checks_result", command: "make check", status: "failed" });
    const passed = runMilestoneKey({ kind: "checks_result", command: "make check", status: "passed" });
    const lint = runMilestoneKey({ kind: "checks_result", command: "make lint", status: "passed" });
    expect(passed).toBe(failed);
    expect(lint).not.toBe(passed);
  });
});
