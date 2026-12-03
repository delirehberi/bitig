import { describe, expect, it } from "vitest";
import { buildDefaultProviderOrder } from "./provider-failover";

describe("buildDefaultProviderOrder", () => {
  it("orders a host's providers Claude, then OpenAI, then Gemini", () => {
    const order = buildDefaultProviderOrder([
      { providerInstanceId: "gemini-antigravity", family: "gemini" },
      { providerInstanceId: "codex", family: "openai" },
      { providerInstanceId: "claudeAgent", family: "claude" },
    ]);

    expect(order).toEqual(["claudeAgent", "codex", "gemini-antigravity"]);
  });

  it("keeps the listed order for instances of the same family", () => {
    const order = buildDefaultProviderOrder([
      { providerInstanceId: "claude-work", family: "claude" },
      { providerInstanceId: "claude-personal", family: "claude" },
    ]);

    expect(order).toEqual(["claude-work", "claude-personal"]);
  });

  it("returns an empty order for a host with no providers", () => {
    expect(buildDefaultProviderOrder([])).toEqual([]);
  });
});
