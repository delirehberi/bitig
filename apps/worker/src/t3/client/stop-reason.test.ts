import { describe, expect, it } from "vitest";
import { parseTurnProviderFailure } from "./stop-reason";

const OBSERVED_NOTICE = "Usage Limit Reached\nYour limit will reset in 4 days, 10 hours";

function turn(...replies: string[]): unknown[] {
  return [
    { type: "user_message", text: "Continue the task" },
    ...replies.map((text) => ({ type: "assistant_message", text })),
  ];
}

describe("parseTurnProviderFailure (#BIT-421)", () => {
  it("reports a completed turn that ended on the observed usage-limit notice", () => {
    expect(parseTurnProviderFailure(turn(OBSERVED_NOTICE))).toBe(OBSERVED_NOTICE);
  });

  it("reports a completed turn that ended on the provider NOT_FOUND message (#BIT-336)", () => {
    expect(parseTurnProviderFailure(turn("Requested entity was not found."))).toBe("Requested entity was not found.");
  });

  it("does not report a completed turn whose reply discusses a usage limit", () => {
    expect(
      parseTurnProviderFailure(turn("Usage limit reached is a common problem. Here is how I would debug it.")),
    ).toBeUndefined();
  });

  it("does not report a notice that an earlier turn ended on", () => {
    const items = [
      { type: "user_message", text: "First" },
      { type: "assistant_message", text: OBSERVED_NOTICE },
      { type: "user_message", text: "Second" },
      { type: "assistant_message", text: "All done." },
    ];
    expect(parseTurnProviderFailure(items)).toBeUndefined();
  });
});
