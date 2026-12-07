import { describe, expect, it } from "vitest";
import { SaveModelLevelGridInputSchema } from "./model-level-grid";
import { levelKeyForTier, modelTierByFamilyRule, suggestLevelByFamilyRule } from "./model-level-rules";
import { DEFAULT_RUN_LEVELS, type RunLevel } from "./run-profile";

function levels(...keys: string[]): RunLevel[] {
  return keys.map((key, order) => ({ key, label: key, description: key, order }));
}

describe("modelTierByFamilyRule", () => {
  it.each([
    ["claude-opus-5-5", "high"],
    ["claude-sonnet-5-5", "mid"],
    ["claude-haiku-5-5", "low"],
    ["gemini-3-pro", "high"],
    ["gemini-3-flash", "low"],
    ["gemini-3-flash-lite", "low"],
    ["gpt-5-codex", "mid"],
    ["gpt-5.1-codex-max", "high"],
    ["gpt-5-codex-mini", "low"],
    ["o4-mini", "low"],
  ] as const)("puts %s in the %s tier", (model, tier) => {
    expect(modelTierByFamilyRule({ model })).toBe(tier);
  });

  it("knows no family whose name only contains a tier word inside another word", () => {
    expect(modelTierByFamilyRule({ model: "gemini-4-hydrogen" })).toBeUndefined();
    expect(modelTierByFamilyRule({ model: "promptless-maxwell" })).toBeUndefined();
  });

  it("falls back to the label when the ID is opaque", () => {
    expect(modelTierByFamilyRule({ model: "m-7f3a", label: "Gemini Flash" })).toBe("low");
  });
});

describe("levelKeyForTier", () => {
  it("maps tiers onto the default cheap, standard and strong levels", () => {
    expect(levelKeyForTier("low", DEFAULT_RUN_LEVELS)).toBe("cheap");
    expect(levelKeyForTier("mid", DEFAULT_RUN_LEVELS)).toBe("standard");
    expect(levelKeyForTier("high", DEFAULT_RUN_LEVELS)).toBe("strong");
  });

  it("maps tiers by position when an org has more levels, following their order", () => {
    const seven = levels("trivial", "cheap", "standard", "wide", "strong", "deep", "max").reverse();

    expect(levelKeyForTier("low", seven)).toBe("cheap");
    expect(levelKeyForTier("mid", seven)).toBe("wide");
    expect(levelKeyForTier("high", seven)).toBe("deep");
  });

  it("returns undefined when the org has no levels", () => {
    expect(levelKeyForTier("high", [])).toBeUndefined();
  });
});

describe("suggestLevelByFamilyRule", () => {
  it("suggests a level for a known family and none for an unknown one", () => {
    expect(suggestLevelByFamilyRule({ model: "claude-opus-5-5" }, DEFAULT_RUN_LEVELS)).toBe("strong");
    expect(suggestLevelByFamilyRule({ model: "gpt-6.1-sol" }, DEFAULT_RUN_LEVELS)).toBeUndefined();
  });
});

describe("SaveModelLevelGridInputSchema", () => {
  const entry = { providerInstanceId: "claudeAgent", model: "claude-opus", levelKey: "strong", status: "confirmed" };

  it("refuses a model mapped twice in one scope", () => {
    const result = SaveModelLevelGridInputSchema.safeParse({
      hostId: "h1",
      entries: [entry, { ...entry, levelKey: "cheap" }],
    });

    expect(result.success).toBe(false);
  });

  it("refuses a provider listed twice in the provider order", () => {
    const result = SaveModelLevelGridInputSchema.safeParse({
      hostId: "h1",
      entries: [entry],
      providerOrder: ["claudeAgent", "claudeAgent"],
    });

    expect(result.success).toBe(false);
  });
});
