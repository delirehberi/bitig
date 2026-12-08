import { describe, expect, it } from "vitest";
import { classifyRunStop, isProviderEntityNotFoundMessage, isProviderUsageLimitMessage } from "./run-failure";

const MORNING_UTC = new Date("2026-12-03T10:00:00.000Z");
const AFTERNOON_UTC = new Date("2026-12-03T13:00:00.000Z");

describe("classifyRunStop: usage limits", () => {
  it("classifies the Claude limit message without a reset time", () => {
    expect(
      classifyRunStop("Usage limit reached: Claude API rate limit reached. Try again later.", "claude", MORNING_UTC),
    ).toEqual({
      class: "usage_limit",
      message: "Claude has hit its usage limit.",
      resetAt: undefined,
    });
  });

  it("reads a Claude clock reset with a parenthesised zone, later the same day", () => {
    const result = classifyRunStop("You've hit your limit · resets 3pm (Europe/Istanbul)", "claude", MORNING_UTC);
    expect(result.class).toBe("usage_limit");
    expect(result.resetAt).toBe("2026-12-03T12:00:00.000Z");
  });

  it("moves a passed clock reset to the next day", () => {
    const result = classifyRunStop("You've hit your limit · resets 3pm (Europe/Istanbul)", "claude", AFTERNOON_UTC);
    expect(result.resetAt).toBe("2026-12-04T12:00:00.000Z");
  });

  it("reads a Claude reset given in UTC", () => {
    const result = classifyRunStop("Usage limit; resets at 18:00 UTC", "claude", MORNING_UTC);
    expect(result.resetAt).toBe("2026-12-03T18:00:00.000Z");
  });

  it("reads a relative Codex reset", () => {
    const result = classifyRunStop(
      "usage_limit_exceeded: You've hit your usage limit. Try again in 2h 13m.",
      "openai",
      MORNING_UTC,
    );
    expect(result).toEqual({
      class: "usage_limit",
      message: "OpenAI has hit its usage limit.",
      resetAt: "2026-12-03T12:13:00.000Z",
    });
  });

  it("reads an Antigravity minutes-only reset", () => {
    const result = classifyRunStop("Quota exhausted for Gemini Pro. Resets in 45m.", "gemini", MORNING_UTC);
    expect(result.class).toBe("usage_limit");
    expect(result.message).toBe("Antigravity has hit its usage limit.");
    expect(result.resetAt).toBe("2026-12-03T10:45:00.000Z");
  });

  it("returns no reset when the zone is missing, so the caller applies its default", () => {
    expect(classifyRunStop("Usage limit; resets at 18:00", "claude", MORNING_UTC).resetAt).toBeUndefined();
  });

  it("returns no reset for an unknown zone name", () => {
    expect(classifyRunStop("resets 3pm (Mars/Olympus)", "claude", MORNING_UTC).resetAt).toBeUndefined();
  });
});

describe("classifyRunStop: credit and sign-in", () => {
  it("classifies an exhausted Claude API balance as credit with no reset", () => {
    const result = classifyRunStop("Credit balance is too low to access the Anthropic API.", "claude", MORNING_UTC);
    expect(result).toEqual({
      class: "credit",
      message: "Claude has no credit left for this account.",
      resetAt: undefined,
    });
  });

  it("classifies an OpenAI quota error as credit, not a usage limit", () => {
    const result = classifyRunStop(
      "You exceeded your current quota, please check your plan and billing details.",
      "openai",
      MORNING_UTC,
    );
    expect(result.class).toBe("credit");
  });

  it("classifies an expired Claude login as provider_sign_in", () => {
    const result = classifyRunStop("API Error: 401 authentication_error. Please run /login", "claude", MORNING_UTC);
    expect(result.class).toBe("provider_sign_in");
    expect(result.message).toBe("Claude needs to be signed in again.");
  });
});

describe("classifyRunStop: transient errors", () => {
  it.each([
    "fetch failed: read ECONNRESET",
    "connect ETIMEDOUT 104.18.0.1:443",
    "socket hang up",
    "Request timed out after 120s",
    "429 Too Many Requests",
    "API Error: 529 Overloaded",
    "502 Bad Gateway",
    "503 Service Unavailable",
  ])("classifies %j as transient", (text) => {
    const result = classifyRunStop(text, "claude", MORNING_UTC);
    expect(result).toEqual({
      class: "transient",
      message: "Claude had a temporary network or overload error.",
      resetAt: undefined,
    });
  });

  it("keeps a 429 with a limit message as usage_limit", () => {
    expect(classifyRunStop("429: rate limit reached for this key", "openai", MORNING_UTC).class).toBe("usage_limit");
  });
});

describe("classifyRunStop: model and option rejections", () => {
  it("names the rejected model in the message", () => {
    const result = classifyRunStop(
      'The agent did not accept the model "gemini-4-argon". Choose another model for this provider, then retry.',
      "gemini",
      MORNING_UTC,
    );
    expect(result).toEqual({
      class: "model_unavailable",
      message: "Antigravity has no model gemini-4-argon.",
      resetAt: undefined,
    });
  });

  it("classifies an OpenAI unknown-model error", () => {
    const result = classifyRunStop(
      "The model `gpt-9-ultra` does not exist or you do not have access to it.",
      "openai",
      MORNING_UTC,
    );
    expect(result).toEqual({
      class: "model_unavailable",
      message: "OpenAI has no model gpt-9-ultra.",
      resetAt: undefined,
    });
  });

  it("classifies a rejected option without a model name", () => {
    const result = classifyRunStop("Unsupported value for effort: xhigh", "claude", MORNING_UTC);
    expect(result).toEqual({
      class: "model_unavailable",
      message: "Claude rejected the requested model or an option.",
      resetAt: undefined,
    });
  });
});

describe("classifyRunStop: provider NOT_FOUND (BIT-336)", () => {
  it("gives the provider's NOT_FOUND message its own class", () => {
    expect(classifyRunStop("Requested entity was not found.", "gemini", MORNING_UTC)).toEqual({
      class: "provider_entity_not_found",
      message: 'Antigravity answered "Requested entity was not found."',
    });
  });

  it("matches a completed turn's reply only when it is the message and nothing else", () => {
    expect(isProviderEntityNotFoundMessage(" Requested entity was not found. ")).toBe(true);
    expect(isProviderEntityNotFoundMessage('I fixed the "Requested entity was not found." handling.')).toBe(false);
  });
});

describe("classifyRunStop: observed Antigravity limit notice (#BIT-421)", () => {
  const OBSERVED_NOTICE = "Usage Limit Reached\nYour limit will reset in 4 days, 10 hours";

  it("classifies the notice as a usage limit and places its reset after four days and ten hours", () => {
    expect(classifyRunStop(OBSERVED_NOTICE, "gemini", MORNING_UTC)).toEqual({
      class: "usage_limit",
      message: "Antigravity has hit its usage limit.",
      resetAt: "2026-12-07T20:00:00.000Z",
    });
  });

  it("reads a day-only reset", () => {
    expect(classifyRunStop("Usage limit reached. Your limit will reset in 1 day.", "gemini", MORNING_UTC).resetAt).toBe(
      "2026-12-04T10:00:00.000Z",
    );
  });

  it("keeps the existing hours-and-minutes reset", () => {
    expect(classifyRunStop("Usage limit reached. Try again in 2h 13m.", "gemini", MORNING_UTC).resetAt).toBe(
      "2026-12-03T12:13:00.000Z",
    );
  });

  it("recognises the notice as a whole completed-turn reply", () => {
    expect(isProviderUsageLimitMessage(OBSERVED_NOTICE)).toBe(true);
    expect(isProviderUsageLimitMessage("Usage Limit Reached. Your limit will reset in 4 days, 10 hours.")).toBe(true);
    expect(isProviderUsageLimitMessage("Usage limit reached")).toBe(true);
  });

  it("does not take ordinary discussion of a usage limit for a provider failure", () => {
    expect(isProviderUsageLimitMessage("Usage limit reached is a common problem. Here is how I would debug it.")).toBe(
      false,
    );
    expect(isProviderUsageLimitMessage("I added handling for the usage limit reached state.\nThe tests pass.")).toBe(
      false,
    );
    expect(isProviderUsageLimitMessage("The rate limit reached 3 retries in the docs.")).toBe(false);
  });
});

describe("classifyRunStop: context and agent errors", () => {
  it("classifies an oversized prompt as context_limit", () => {
    const result = classifyRunStop("Error: prompt is too long: 201340 tokens > 200000 maximum", "claude", MORNING_UTC);
    expect(result).toEqual({
      class: "context_limit",
      message: "The run exceeded the Claude context window.",
      resetAt: undefined,
    });
  });

  it("classifies a crashed agent as agent_error", () => {
    expect(classifyRunStop("Agent crashed while running the tool", "openai", MORNING_UTC).class).toBe("agent_error");
  });

  it("keeps a 500 as transient rather than agent_error", () => {
    expect(classifyRunStop("500 Internal server error", "gemini", MORNING_UTC).class).toBe("transient");
  });
});

describe("classifyRunStop: unknown floor", () => {
  it("returns unknown with a fixed message for text nothing matches", () => {
    expect(classifyRunStop("Task finished with 3 failing tests", "claude", MORNING_UTC)).toEqual({
      class: "unknown",
      message: "The run stopped for an unrecognised reason.",
      resetAt: undefined,
    });
  });
});
