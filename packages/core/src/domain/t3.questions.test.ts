import { describe, expect, it } from "vitest";
import { formatT3PendingQuestionsNeedsHuman } from "./t3";
import { NEEDS_HUMAN_MAX } from "./constants";

describe("formatT3PendingQuestionsNeedsHuman (#BIT-255)", () => {
  it("returns undefined for empty or blank questions", () => {
    expect(formatT3PendingQuestionsNeedsHuman([])).toBeUndefined();
    expect(formatT3PendingQuestionsNeedsHuman([{ id: "q1", question: "   " }])).toBeUndefined();
  });

  it("formats single and multiple questions with optional headers and truncates to NEEDS_HUMAN_MAX", () => {
    expect(
      formatT3PendingQuestionsNeedsHuman([
        { id: "q1", header: "Scope", question: "Include migration?" },
        { id: "q2", question: "Target environment?" },
      ]),
    ).toBe("Scope: Include migration?\nTarget environment?");

    const huge = formatT3PendingQuestionsNeedsHuman([
      { id: "q3", header: "Long", question: "x".repeat(NEEDS_HUMAN_MAX + 100) },
    ]);
    expect(huge).toBeDefined();
    expect(huge?.length).toBe(NEEDS_HUMAN_MAX);
  });
});
