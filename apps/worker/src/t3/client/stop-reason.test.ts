import { describe, expect, it } from "vitest";
import { parseTurnEnd, parseTurnProviderFailure } from "./stop-reason";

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

describe("parseTurnProviderFailure on error items (#BIT-459)", () => {
  const error = { type: "error", title: "Provider error", text: "RESOURCE_EXHAUSTED: quota exceeded" };

  it("reports a completed turn whose last word is an error event", () => {
    const items = [...turn("Starting on the first child."), error, { type: "checkpoint", text: "[]" }];
    expect(parseTurnProviderFailure(items)).toBe("Provider error: RESOURCE_EXHAUSTED: quota exceeded");
  });

  it.each([
    { name: "work", next: { type: "command_execution", text: "make check" } },
    { name: "a reply", next: { type: "assistant_message", text: "Retried, all done." } },
  ])("does not report an error the turn recovered from with $name", ({ next }) => {
    expect(parseTurnProviderFailure([...turn("Starting."), error, next])).toBeUndefined();
  });

  it("ignores a notice that only warns about usage, but reports one that is the limit itself", () => {
    const notice = (text: string) => [...turn("All done."), { type: "system_notice", text }];
    expect(parseTurnProviderFailure(notice("You have used 90% of your usage limit."))).toBeUndefined();
    expect(parseTurnProviderFailure(notice("Usage limit reached"))).toBe("Usage limit reached");
  });
});

describe("parseTurnEnd (#BIT-459)", () => {
  it("falls back to the last assistant message, however long, without calling it an error", () => {
    const reply = `The 429 handling is done. ${"detail ".repeat(100)}`.trim();
    expect(parseTurnEnd(turn("First", reply))).toEqual({ text: reply, isError: false });
  });

  it("says nothing for a turn without a message", () => {
    expect(parseTurnEnd([{ type: "user_message", text: "Go" }])).toBeUndefined();
  });
});
