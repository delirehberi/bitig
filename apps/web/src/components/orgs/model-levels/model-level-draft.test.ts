import { describe, expect, it } from "vitest";
import type { ModelLevelGrid, ModelLevelGridEntry } from "@bitig/core";
import {
  cellEntries,
  draftFromGrid,
  moveProvider,
  placeModel,
  setModelStatus,
  toSaveInput,
  toggleProviderInChain,
  unassignedModels,
} from "./model-level-draft";

const LEVEL_KEYS = ["cheap", "strong"];

function gridEntry(
  providerInstanceId: string,
  model: string,
  levelKey: string,
  overrides: Partial<ModelLevelGridEntry> = {},
): ModelLevelGridEntry {
  return {
    providerInstanceId,
    model,
    options: null,
    levelKey,
    rank: 0,
    status: "confirmed",
    source: "manual",
    inherited: false,
    ...overrides,
  };
}

function grid(overrides: Partial<ModelLevelGrid> = {}): ModelLevelGrid {
  return {
    hostId: "host-a",
    levels: LEVEL_KEYS.map((key, order) => ({ key, label: key, description: key, order })),
    entries: [
      gridEntry("claudeAgent", "claude-opus", "strong", { inherited: true }),
      gridEntry("claudeAgent", "claude-opus-fast", "strong", { rank: 1 }),
      gridEntry("codex", "gpt-mini", "cheap", { status: "suggested", source: "rule" }),
      gridEntry("codex", "gpt-old", "retired"),
    ],
    catalog: [
      { providerInstanceId: "claudeAgent", model: "claude-opus" },
      { providerInstanceId: "codex", model: "gpt-mini" },
      { providerInstanceId: "codex", model: "gpt-new", label: "GPT New" },
    ],
    providers: [
      { providerInstanceId: "codex", family: "openai" },
      { providerInstanceId: "claudeAgent", family: "claude" },
      { providerInstanceId: "custom" },
    ],
    providerOrder: ["claudeAgent", "codex"],
    routerEnabled: true,
    ...overrides,
  };
}

describe("model level draft (BIT-296)", () => {
  it("drops mappings to removed levels and puts the host's chain first in the columns", () => {
    const draft = draftFromGrid(grid());

    expect(draft.entries.map((entry) => entry.model)).toEqual(["claude-opus", "claude-opus-fast", "gpt-mini"]);
    expect(draft.providers).toEqual(["claudeAgent", "codex", "custom"]);
    expect(draft.chainLength).toBe(2);
    expect(unassignedModels(draft, grid().catalog).map((model) => model.model)).toEqual(["gpt-new"]);
  });

  it("orders the default scope's columns by provider family", () => {
    const draft = draftFromGrid(grid({ hostId: null, providerOrder: [] }));

    expect(draft.providers).toEqual(["claudeAgent", "codex", "custom"]);
    expect(draft.chainLength).toBe(0);
  });

  it("confirms a model moved to another level or placed from the unassigned list, but not one reordered in place", () => {
    let draft = draftFromGrid(grid());
    draft = placeModel(draft, { providerInstanceId: "codex", model: "gpt-new" }, { levelKey: "cheap", index: 0 });
    draft = placeModel(draft, { providerInstanceId: "codex", model: "gpt-mini" }, { levelKey: "cheap", index: 0 });

    expect(cellEntries(draft, "cheap", "codex").map((entry) => [entry.model, entry.status])).toEqual([
      ["gpt-mini", "suggested"],
      ["gpt-new", "confirmed"],
    ]);

    draft = placeModel(draft, { providerInstanceId: "codex", model: "gpt-mini" }, { levelKey: "strong", index: 0 });
    expect(draft.entries.find((entry) => entry.model === "gpt-mini")).toMatchObject({
      levelKey: "strong",
      status: "confirmed",
    });
  });

  it("makes an edited cell the host's own so inherited and own ranks never mix", () => {
    const draft = placeModel(
      draftFromGrid(grid()),
      { providerInstanceId: "claudeAgent", model: "claude-opus-fast" },
      { levelKey: "strong", index: 0 },
    );

    expect(toSaveInput(draft, LEVEL_KEYS).entries).toEqual([
      { providerInstanceId: "codex", model: "gpt-mini", levelKey: "cheap", status: "suggested" },
      { providerInstanceId: "claudeAgent", model: "claude-opus-fast", levelKey: "strong", status: "confirmed" },
      { providerInstanceId: "claudeAgent", model: "claude-opus", levelKey: "strong", status: "confirmed" },
    ]);
  });

  it("keeps untouched inherited defaults out of the host's save", () => {
    const draft = setModelStatus(draftFromGrid(grid()), { providerInstanceId: "codex", model: "gpt-mini" }, "rejected");

    expect(toSaveInput(draft, LEVEL_KEYS)).toEqual({
      hostId: "host-a",
      entries: [
        { providerInstanceId: "codex", model: "gpt-mini", levelKey: "cheap", status: "rejected" },
        { providerInstanceId: "claudeAgent", model: "claude-opus-fast", levelKey: "strong", status: "confirmed" },
      ],
    });
  });

  it("sends the chain only after it changes", () => {
    let draft = draftFromGrid(grid());
    draft = moveProvider(draft, "codex", -1);
    draft = toggleProviderInChain(draft, "custom");
    draft = toggleProviderInChain(draft, "claudeAgent");

    expect(toSaveInput(draft, LEVEL_KEYS).providerOrder).toEqual(["codex", "custom"]);
    expect(draft.providers).toEqual(["codex", "custom", "claudeAgent"]);
    expect(moveProvider(draft, "codex", -1)).toBe(draft);
  });
});
