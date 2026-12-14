import { describe, expect, it } from "vitest";
import { classifyRunEnd, isProviderErrorMessage, RunEndReasonSchema, toRunEndReason } from "./run-end-reason";

const AT = "2026-12-14T00:00:00.000Z";

describe("classifyRunEnd (#BIT-459)", () => {
  it.each([
    ["Usage Limit Reached\nYour limit will reset in 4 days, 10 hours", "quota"],
    ["Codex usage_limit_exceeded; try again in 3h", "quota"],
    ["You've hit your limit · resets 3pm (Europe/Istanbul)", "quota"],
    ["Credit balance is too low", "quota"],
    ["insufficient_quota: You exceeded your current quota", "quota"],
    ["RESOURCE_EXHAUSTED", "quota"],
    ["Request failed with status 429", "quota"],
    ['API Error: 401 {"type":"error","error":{"type":"authentication_error"}}', "auth"],
    ["Invalid API key · Please run /login", "auth"],
    ["context_length_exceeded", "context_length"],
    ["Prompt is too long: 210000 tokens > 200000 maximum", "context_length"],
    ["Input exceeds the context window limit", "context_length"],
    ["Requested entity was not found.", "other"],
    ["Agent process exited with code 1", "other"],
  ])("reads %j as %s", (text, category) => {
    expect(classifyRunEnd(text)).toBe(category);
  });
});

describe("isProviderErrorMessage (#BIT-459)", () => {
  it.each([
    "Usage Limit Reached\nYour limit will reset in 4 days, 10 hours",
    "Requested entity was not found.",
    "You've hit your limit · resets 3pm (Europe/Istanbul)",
    "You've hit your usage limit. Upgrade to Pro or try again at 3:15 PM.",
    "Credit balance is too low",
    "Invalid API key · Please run /login",
    "Prompt is too long",
    "API Error: 529 Overloaded. Try again later.",
    'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error"}}',
  ])("accepts the whole provider message %j", (text) => {
    expect(isProviderErrorMessage(text)).toBe(true);
  });

  it.each([
    "I fixed the 401 handling and the rate limit tests pass.",
    "You've hit your limit is the banner users see. I reworded it.",
    "API Error: 500 responses are now retried.",
    "Prompt is too long to keep in one file, so I split it.",
    "Done.",
  ])("rejects the ordinary reply %j", (text) => {
    expect(isProviderErrorMessage(text)).toBe(false);
  });
});

describe("toRunEndReason (#BIT-459)", () => {
  it("does not read an error category into an agent's ordinary reply", () => {
    const text = "The quota check now returns 429.";
    expect(toRunEndReason({ text, isError: false }, AT)).toEqual({ category: "other", text, at: AT });
    expect(toRunEndReason({ text, isError: true }, AT).category).toBe("quota");
  });

  it("truncates a long message to what the schema stores", () => {
    const reason = toRunEndReason({ text: "word ".repeat(1000), isError: false }, AT);
    expect(RunEndReasonSchema.parse(reason)).toEqual(reason);
    expect(reason.text.endsWith("…")).toBe(true);
  });
});
