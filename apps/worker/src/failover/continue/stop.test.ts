import { describe, expect, it } from "vitest";
import { classifyStop, isFailoverStop } from "./stop";

const GEMINI_RUN = { providerInstanceId: "antigravity", model: "gemini-pro" };
const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const OBSERVED_NOTICE = "Usage Limit Reached\nYour limit will reset in 4 days, 10 hours";

describe("failover stop classification of the observed limit (#BIT-421)", () => {
  it("routes the observed notice to failover as a usage limit with its parsed reset", () => {
    expect(isFailoverStop(GEMINI_RUN, OBSERVED_NOTICE, NOW)).toBe(true);
    expect(classifyStop(GEMINI_RUN, OBSERVED_NOTICE, NOW)?.resetAt).toBe("2026-12-07T20:00:00.000Z");
  });
});
