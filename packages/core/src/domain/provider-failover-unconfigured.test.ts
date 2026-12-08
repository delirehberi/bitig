import { describe, expect, it } from "vitest";
import type { RuntimeModel } from "./agent-runtime";
import {
  listContinueModelOptions,
  listUnconfiguredCandidates,
  pickAvailableModel,
  type ModelLevelCandidate,
} from "./provider-failover";
import type { RunLevel } from "./run-profile";

const RESET_LATER = "2026-12-08T18:00:00.000Z";
const LEVELS: RunLevel[] = [
  { key: "standard", label: "Standard", description: "s", order: 0 },
  { key: "strong", label: "Strong", description: "x", order: 1 },
];
const PROVIDER_ORDER = ["claudeAgent", "codex", "antigravity"];

const CONFIGURED: ModelLevelCandidate = {
  providerInstanceId: "claudeAgent",
  model: "claude-opus",
  options: null,
  levelKey: "standard",
  rank: 0,
  status: "confirmed",
};
const CATALOG: RuntimeModel[] = [
  { providerInstanceId: "claudeAgent", model: "claude-opus", displayName: "Claude Opus" },
  { providerInstanceId: "claudeAgent", model: "claude-haiku", displayName: "Claude Haiku" },
  { providerInstanceId: "codex", model: "gpt-test", label: "GPT Test" },
  { providerInstanceId: "antigravity", model: "gemini-pro" },
];

describe("listUnconfiguredCandidates (#BIT-421)", () => {
  it("lists host models that no confirmed level names, in the host's provider order", () => {
    expect(
      listUnconfiguredCandidates({
        catalog: CATALOG,
        modelLevels: [CONFIGURED],
        unavailable: [],
        providerOrder: PROVIDER_ORDER,
      }),
    ).toEqual([
      { providerInstanceId: "claudeAgent", model: "claude-haiku", label: "Claude Haiku" },
      { providerInstanceId: "codex", model: "gpt-test", label: "GPT Test" },
      { providerInstanceId: "antigravity", model: "gemini-pro", label: "gemini-pro" },
    ]);
  });

  it("offers nothing from a provider that is out of rotation on the host", () => {
    const candidates = listUnconfiguredCandidates({
      catalog: CATALOG,
      modelLevels: [CONFIGURED],
      unavailable: [{ providerInstanceId: "codex", until: RESET_LATER }],
      providerOrder: PROVIDER_ORDER,
    });
    expect(candidates.map((candidate) => candidate.providerInstanceId)).not.toContain("codex");
  });

  it("is empty when every host model is configured", () => {
    expect(
      listUnconfiguredCandidates({
        catalog: CATALOG.slice(0, 1),
        modelLevels: [CONFIGURED],
        unavailable: [],
        providerOrder: PROVIDER_ORDER,
      }),
    ).toEqual([]);
  });
});

describe("continuation options stay on confirmed models (#BIT-421)", () => {
  it("never offers an unconfigured host model to continue on, so it needs a new approval", () => {
    const options = listContinueModelOptions({
      levels: LEVELS,
      levelKey: "standard",
      providerOrder: PROVIDER_ORDER,
      modelLevels: [CONFIGURED],
      health: [],
    });
    expect(options.map((option) => `${option.providerInstanceId}/${option.model}`)).toEqual([
      "claudeAgent/claude-opus",
    ]);
  });
});

describe("pickAvailableModel with exhausted configured candidates (#BIT-421)", () => {
  it("reports none available instead of choosing an unconfigured catalog model", () => {
    const result = pickAvailableModel({
      levels: LEVELS,
      levelKey: "standard",
      providerOrder: PROVIDER_ORDER,
      modelLevels: [CONFIGURED],
      unavailable: [{ providerInstanceId: "claudeAgent", until: RESET_LATER }],
      catalog: CATALOG,
    });
    expect(result).toEqual({ available: false, levelKey: "standard", until: RESET_LATER });
  });
});
