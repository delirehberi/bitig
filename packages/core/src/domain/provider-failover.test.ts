import { describe, expect, it } from "vitest";
import type { RuntimeModel } from "./agent-runtime";
import {
  buildDefaultProviderOrder,
  carryEffortOption,
  inferProviderFamily,
  levelForSelection,
  listContinueModelOptions,
  pickAvailableModel,
  readEffortOption,
  type ModelLevelCandidate,
  type PickAvailableModelInput,
} from "./provider-failover";
import type { RunLevel } from "./run-profile";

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

const CLAUDE = "claudeAgent";
const CODEX = "codex";
const GEMINI = "antigravity";
const RESET_EARLY = "2026-12-03T11:00:00.000Z";
const RESET_LATE = "2026-12-03T15:00:00.000Z";

const LEVELS: RunLevel[] = [
  { key: "cheap", label: "Cheap", description: "c", order: 0 },
  { key: "standard", label: "Standard", description: "s", order: 1 },
  { key: "strong", label: "Strong", description: "x", order: 2 },
];

function mapping(
  providerInstanceId: string,
  model: string,
  levelKey: string,
  extra: Partial<ModelLevelCandidate> = {},
): ModelLevelCandidate {
  return { providerInstanceId, model, options: null, levelKey, rank: 0, status: "confirmed", ...extra };
}

const MODEL_LEVELS: ModelLevelCandidate[] = [
  mapping(CLAUDE, "claude-opus", "strong", { options: [{ id: "effort", value: "high" }] }),
  mapping(CODEX, "gpt-codex-max", "strong", { options: [{ id: "reasoningEffort", value: "medium" }] }),
  mapping(GEMINI, "gemini-pro", "strong"),
  mapping(CLAUDE, "claude-sonnet", "standard"),
  mapping(CODEX, "gpt-codex", "standard"),
];

const CATALOG: RuntimeModel[] = [
  {
    providerInstanceId: CODEX,
    model: "gpt-codex-max",
    options: [{ id: "reasoningEffort", values: ["low", "medium", "high"] }],
  },
  { providerInstanceId: GEMINI, model: "gemini-pro", options: [{ id: "thinking_level", values: ["low", "high"] }] },
];

function pick(overrides: Partial<PickAvailableModelInput>): ReturnType<typeof pickAvailableModel> {
  return pickAvailableModel({
    levels: LEVELS,
    levelKey: "strong",
    providerOrder: [CLAUDE, CODEX, GEMINI],
    modelLevels: MODEL_LEVELS,
    unavailable: [],
    ...overrides,
  });
}

describe("pickAvailableModel (#BIT-295)", () => {
  it("keeps the preferred selection while its provider is available", () => {
    const preferred = { providerInstanceId: CODEX, model: "gpt-codex-max" };

    expect(pick({ preferred })).toEqual({
      available: true,
      selection: preferred,
      levelKey: "strong",
      substituted: false,
    });
  });

  it("skips a limited provider and takes the next confirmed model at the same level in provider order", () => {
    const result = pick({
      preferred: { providerInstanceId: CLAUDE, model: "claude-opus" },
      unavailable: [{ providerInstanceId: CLAUDE, until: RESET_EARLY }],
    });

    expect(result).toMatchObject({ available: true, levelKey: "strong", substituted: true });
    expect(result.available && result.selection.model).toBe("gpt-codex-max");
  });

  it("never picks a model whose level is only suggested", () => {
    const result = pick({
      modelLevels: [
        mapping(CODEX, "gpt-codex-max", "strong", { status: "suggested" }),
        mapping(GEMINI, "gemini-pro", "strong"),
      ],
      unavailable: [{ providerInstanceId: CLAUDE, until: RESET_EARLY }],
    });

    expect(result.available && result.selection.providerInstanceId).toBe(GEMINI);
  });

  it("uses the lowest-ranked model when a provider has several at the level", () => {
    const result = pick({
      providerOrder: [CODEX],
      modelLevels: [
        mapping(CODEX, "gpt-second", "strong", { rank: 1 }),
        mapping(CODEX, "gpt-first", "strong", { rank: 0 }),
      ],
    });

    expect(result.available && result.selection.model).toBe("gpt-first");
  });

  it("goes up one level when nothing is free at the run's level", () => {
    const result = pick({
      levelKey: "standard",
      providerOrder: [CLAUDE, GEMINI],
      unavailable: [{ providerInstanceId: CLAUDE, until: RESET_EARLY }],
    });

    expect(result).toMatchObject({ available: true, levelKey: "strong", substituted: true });
    expect(result.available && result.selection.model).toBe("gemini-pro");
  });

  it("never goes down a level or more than one level up", () => {
    const downOnly = pick({
      levelKey: "strong",
      modelLevels: [mapping(CODEX, "gpt-codex", "standard")],
    });
    const twoUp = pick({ levelKey: "cheap", modelLevels: [mapping(CODEX, "gpt-codex-max", "strong")] });

    expect(downOnly.available).toBe(false);
    expect(twoUp.available).toBe(false);
  });

  it("reports the earliest reset among the skipped providers when none is free", () => {
    const result = pick({
      preferred: { providerInstanceId: CLAUDE, model: "claude-opus" },
      unavailable: [
        { providerInstanceId: CLAUDE, until: RESET_LATE },
        { providerInstanceId: CODEX, until: RESET_EARLY },
        { providerInstanceId: GEMINI, until: RESET_LATE },
      ],
    });

    expect(result).toEqual({ available: false, levelKey: "strong", until: RESET_EARLY });
  });

  it("skips excluded providers even when they are available", () => {
    const result = pick({
      preferred: { providerInstanceId: CLAUDE, model: "claude-opus" },
      exclude: [CLAUDE, CODEX],
    });

    expect(result.available && result.selection.providerInstanceId).toBe(GEMINI);
  });

  it("carries effort to the substitute under its own option name when its catalog supports the value", () => {
    const result = pick({
      unavailable: [{ providerInstanceId: CLAUDE, until: RESET_EARLY }],
      effort: "high",
      catalog: CATALOG,
    });

    expect(result.available && result.selection.options).toEqual([{ id: "reasoningEffort", value: "high" }]);
  });

  it("keeps the substitute's mapped options without a catalog", () => {
    const result = pick({ unavailable: [{ providerInstanceId: CLAUDE, until: RESET_EARLY }], effort: "high" });

    expect(result.available && result.selection.options).toEqual([{ id: "reasoningEffort", value: "medium" }]);
  });

  it("uses the latest reset when a provider has multiple active unavailability entries", () => {
    const result = pick({
      providerOrder: [CLAUDE],
      unavailable: [
        { providerInstanceId: CLAUDE, until: RESET_EARLY },
        { providerInstanceId: CLAUDE, until: RESET_LATE },
      ],
    });

    expect(result).toEqual({ available: false, levelKey: "strong", until: RESET_LATE });
  });

  it("ignores an excluded preferred provider when computing the earliest reset", () => {
    const result = pick({
      preferred: { providerInstanceId: CLAUDE, model: "claude-opus" },
      exclude: [CLAUDE],
      unavailable: [
        { providerInstanceId: CLAUDE, until: RESET_EARLY },
        { providerInstanceId: CODEX, until: RESET_LATE },
        { providerInstanceId: GEMINI, until: RESET_LATE },
      ],
    });

    expect(result).toEqual({ available: false, levelKey: "strong", until: RESET_LATE });
  });

  it("reports the earliest reset across the requested level and one level up when none is free", () => {
    const result = pick({
      levelKey: "standard",
      providerOrder: [CLAUDE, GEMINI],
      unavailable: [
        { providerInstanceId: CLAUDE, until: RESET_LATE },
        { providerInstanceId: GEMINI, until: RESET_EARLY },
      ],
    });

    expect(result).toEqual({ available: false, levelKey: "standard", until: RESET_EARLY });
  });
});

describe("carryEffortOption", () => {
  it("leaves the target unchanged when the target model does not offer that effort value", () => {
    const target = { providerInstanceId: GEMINI, model: "gemini-pro" };

    expect(carryEffortOption(target, "medium", CATALOG)).toBe(target);
  });

  it("uses Antigravity's thinking_level name and preserves non-effort options", () => {
    const target = {
      providerInstanceId: GEMINI,
      model: "gemini-pro",
      options: [
        { id: "fastMode", value: true },
        { id: "thinking_level", value: "low" },
      ],
    };

    expect(carryEffortOption(target, "high", CATALOG).options).toEqual([
      { id: "fastMode", value: true },
      { id: "thinking_level", value: "high" },
    ]);
  });
});

describe("readEffortOption", () => {
  it("reads effort under any provider's alias and ignores other options", () => {
    expect(
      readEffortOption([
        { id: "fastMode", value: false },
        { id: "reasoningEffort", value: "low" },
      ]),
    ).toBe("low");
    expect(readEffortOption([{ id: "thinking_level", value: "high" }])).toBe("high");
    expect(readEffortOption([{ id: "fastMode", value: false }])).toBeUndefined();
  });
});

describe("levelForSelection", () => {
  it("takes a manually picked model's level from its confirmed mapping", () => {
    expect(levelForSelection({ providerInstanceId: CODEX, model: "gpt-codex" }, MODEL_LEVELS, "strong")).toBe(
      "standard",
    );
  });

  it("falls back to the project's default level for an unmapped or unconfirmed model", () => {
    const suggested = [mapping(CODEX, "gpt-new", "cheap", { status: "suggested" })];

    expect(levelForSelection({ providerInstanceId: CODEX, model: "gpt-new" }, suggested, "standard")).toBe("standard");
    expect(levelForSelection({ providerInstanceId: CODEX, model: "gpt-new" }, suggested, null)).toBeUndefined();
  });
});

describe("inferProviderFamily", () => {
  it("recognises T3 provider instance IDs and driver kinds", () => {
    expect(inferProviderFamily("claudeAgent")).toBe("claude");
    expect(inferProviderFamily("work-account", "codex")).toBe("openai");
    expect(inferProviderFamily("antigravity")).toBe("gemini");
    expect(inferProviderFamily("ollama")).toBeUndefined();
  });
});

describe("listContinueModelOptions (#BIT-301)", () => {
  it("returns confirmed models at the run's level or above (never lower or suggested) with health state", () => {
    const options = listContinueModelOptions({
      levels: LEVELS,
      levelKey: "standard",
      providerOrder: [CLAUDE, CODEX, GEMINI],
      modelLevels: [
        ...MODEL_LEVELS,
        mapping(CLAUDE, "claude-haiku", "cheap"),
        mapping(CODEX, "gpt-unconfirmed", "standard", { status: "suggested" }),
        mapping(GEMINI, "gemini-rejected", "strong", { status: "rejected" }),
      ],
      health: [{ providerInstanceId: CLAUDE, status: "limited", until: RESET_EARLY }],
    });

    expect(
      options.map((item) => `${item.levelKey}:${item.providerInstanceId}:${item.model}:${String(item.available)}`),
    ).toEqual([
      `standard:${CLAUDE}:claude-sonnet:false`,
      `standard:${CODEX}:gpt-codex:true`,
      `strong:${CLAUDE}:claude-opus:false`,
      `strong:${CODEX}:gpt-codex-max:true`,
      `strong:${GEMINI}:gemini-pro:true`,
    ]);
    expect(options[0]).toMatchObject({
      levelLabel: "Standard",
      unavailableStatus: "limited",
      unavailableUntil: RESET_EARLY,
    });
  });

  it("includes every confirmed level when the run's level is unknown", () => {
    const options = listContinueModelOptions({
      levels: LEVELS,
      levelKey: undefined,
      providerOrder: [CLAUDE, CODEX, GEMINI],
      modelLevels: [...MODEL_LEVELS, mapping(CLAUDE, "claude-haiku", "cheap")],
      health: [],
    });

    expect(options.some((item) => item.levelKey === "cheap")).toBe(true);
    expect(options.some((item) => item.levelKey === "strong")).toBe(true);
  });
});
