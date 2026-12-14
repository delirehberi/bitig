import type { ChecklistItem, RunLogEntry } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { groupRunLog } from "./group-run-log";

const STEP_ONE_START = "2026-12-03T12:00:00.000Z";
const STEP_ONE_END = "2026-12-03T12:05:00.000Z";
const GAP_BETWEEN_STEPS = "2026-12-03T12:07:00.000Z";
const STEP_TWO_START = "2026-12-03T12:10:00.000Z";
const BEFORE_PLAN = "2026-12-03T11:59:00.000Z";

const PLAN: ChecklistItem[] = [
  { text: "Read the code", done: true, startedAt: STEP_ONE_START, completedAt: STEP_ONE_END },
  { text: "Write the drawer", done: false, startedAt: STEP_TWO_START },
];

function entry(
  position: number,
  kind: RunLogEntry["kind"],
  label: string,
  atOrOpts: string | { readonly at: string; readonly text: string },
): RunLogEntry {
  if (typeof atOrOpts === "string") {
    return { position, kind, label, at: atOrOpts };
  }
  return { position, kind, label, at: atOrOpts.at, text: atOrOpts.text };
}

describe("groupRunLog", () => {
  it("puts each entry under the plan step that was doing at its time, in thread order", () => {
    const sections = groupRunLog(
      [entry(0, "command", "Ran command", STEP_ONE_START), entry(1, "command", "Ran command", STEP_TWO_START)],
      PLAN,
    );
    expect(sections.map((section) => section.title)).toEqual(["Step 1: Read the code", "Step 2: Write the drawer"]);
    expect(sections.map((section) => section.blocks[0]?.entries[0]?.position)).toEqual([0, 1]);
  });

  it("keeps the thread's order when work happens before, between and after plan steps (#BIT-459)", () => {
    const sections = groupRunLog(
      [
        entry(4, "assistant", "Agent", STEP_TWO_START),
        entry(2, "command", "Ran command", GAP_BETWEEN_STEPS),
        entry(0, "user", "You", BEFORE_PLAN),
        entry(3, "command", "Ran command", STEP_TWO_START),
        entry(1, "command", "Ran command", STEP_ONE_START),
      ],
      PLAN,
    );
    expect(sections.map((section) => section.title)).toEqual([
      "Outside plan steps",
      "Step 1: Read the code",
      "Outside plan steps",
      "Step 2: Write the drawer",
    ]);
    const positions = sections
      .flatMap((section) => section.blocks.flatMap((block) => block.entries))
      .map((e) => e.position);
    expect(positions).toEqual([0, 1, 2, 3, 4]);
    expect(new Set(sections.map((section) => section.key)).size).toBe(sections.length);
  });

  it("collapses consecutive entries of one kind into a counted block, in thread order", () => {
    const sections = groupRunLog(
      [
        entry(0, "command", "Ran command", STEP_ONE_START),
        entry(1, "command", "Ran command", STEP_ONE_START),
        entry(2, "edit", "Changed file", STEP_ONE_START),
        entry(3, "user", "You", { at: STEP_ONE_START, text: "wrap it up" }),
      ],
      PLAN,
    );
    const titles = sections[0]?.blocks.map((block) => block.title);
    expect(titles).toEqual(["Ran 2 commands", "Changed 1 file", "You"]);
  });

  it("keeps messages on their own rows even when they follow the same kind", () => {
    const sections = groupRunLog(
      [
        entry(0, "user", "You", { at: STEP_ONE_START, text: "first" }),
        entry(1, "user", "You", { at: STEP_ONE_START, text: "second" }),
      ],
      PLAN,
    );
    expect(sections[0]?.blocks.map((block) => block.entries.length)).toEqual([1, 1]);
  });

  it("puts entries outside every step in their own section, and names it run activity without a plan", () => {
    const withPlan = groupRunLog([entry(0, "command", "Ran command", BEFORE_PLAN)], PLAN);
    expect(withPlan.map((section) => section.title)).toEqual(["Outside plan steps"]);

    const withoutPlan = groupRunLog([entry(0, "command", "Ran command", BEFORE_PLAN)], []);
    expect(withoutPlan.map((section) => section.title)).toEqual(["Run activity"]);
  });

  it("counts the completion moment as part of the step, and a gap before the next step as outside the plan", () => {
    const atCompletion = groupRunLog([entry(0, "thinking", "Thinking", STEP_ONE_END)], PLAN);
    expect(atCompletion[0]?.title).toBe("Step 1: Read the code");

    const inGap = groupRunLog([entry(0, "thinking", "Thinking", GAP_BETWEEN_STEPS)], PLAN);
    expect(inGap[0]?.title).toBe("Outside plan steps");
  });
});
