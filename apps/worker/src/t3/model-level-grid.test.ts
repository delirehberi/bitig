import { NotFoundError, ValidationError } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { loadModelLevelGrid, saveModelLevelGrid, topConfirmedModels } from "./model-level-grid";
import { CLAUDE, CODEX, GEMINI, HOST_ID, LEVELS, entry, fakeGridDeps } from "./test-helpers/model-level-fakes";

describe("loadModelLevelGrid", () => {
  it("shows a host's own mappings plus the org defaults it does not override", async () => {
    const { deps } = fakeGridDeps({
      rows: [
        entry(CLAUDE, "claude-opus-5-5", "strong", { hostId: null }),
        entry(CLAUDE, "claude-haiku-5-5", "cheap", { hostId: null }),
        entry(CLAUDE, "claude-haiku-5-5", "standard", { status: "rejected" }),
      ],
    });

    const grid = await loadModelLevelGrid(deps, HOST_ID);

    expect(grid.entries.map((item) => [item.model, item.levelKey, item.status, item.inherited])).toEqual([
      ["claude-haiku-5-5", "standard", "rejected", false],
      ["claude-opus-5-5", "strong", "confirmed", true],
    ]);
    expect(grid.providerOrder).toEqual([CLAUDE, CODEX, GEMINI]);
  });

  it("still shows saved mappings when the host's catalog cannot be loaded", async () => {
    const { deps } = fakeGridDeps({
      rows: [entry(CODEX, "gpt-5-codex", "standard")],
      catalog: new Error("host offline"),
    });

    const grid = await loadModelLevelGrid(deps, HOST_ID);

    expect(grid.catalog).toEqual([]);
    expect(grid.catalogError).toBe("host offline");
    expect(grid.entries).toHaveLength(1);
  });

  it("has no provider order in the org default scope", async () => {
    const { deps } = fakeGridDeps();

    expect((await loadModelLevelGrid(deps, null)).providerOrder).toEqual([]);
  });
});

describe("topConfirmedModels", () => {
  const grid = (rows: ReturnType<typeof entry>[]) => rows.map((row) => ({ ...row, inherited: false }));

  it("takes the first provider in the order with a confirmed model, lowest rank first, and skips suggestions", () => {
    const top = topConfirmedModels(
      LEVELS,
      grid([
        entry(CLAUDE, "claude-opus-5-5", "strong", { status: "suggested" }),
        entry(CODEX, "gpt-5-codex-max", "strong", { rank: 1 }),
        entry(CODEX, "gpt-5-codex-pro", "strong", { rank: 0, options: [{ id: "reasoningEffort", value: "high" }] }),
      ]),
      [CLAUDE, CODEX],
    );

    expect(top.get("strong")).toEqual({
      providerInstanceId: CODEX,
      model: "gpt-5-codex-pro",
      options: [{ id: "reasoningEffort", value: "high" }],
    });
    expect(top.has("cheap")).toBe(false);
  });
});

describe("saveModelLevelGrid", () => {
  it("ranks models by their position in each level and keeps a confirmed suggestion's source", async () => {
    const fake = fakeGridDeps({
      rows: [entry(CODEX, "gpt-5-codex", "standard", { status: "suggested", source: "rule" })],
    });

    await saveModelLevelGrid(fake.deps, {
      hostId: HOST_ID,
      entries: [
        { providerInstanceId: CLAUDE, model: "claude-haiku-5-5", levelKey: "standard", status: "confirmed" },
        { providerInstanceId: CODEX, model: "gpt-5-codex", levelKey: "standard", status: "confirmed" },
        { providerInstanceId: CLAUDE, model: "claude-opus-5-5", levelKey: "strong", status: "suggested" },
      ],
    });

    expect(fake.rows().map((row) => [row.model, row.levelKey, row.rank, row.status, row.source])).toEqual([
      ["claude-haiku-5-5", "standard", 0, "confirmed", "manual"],
      ["gpt-5-codex", "standard", 1, "confirmed", "rule"],
      ["claude-opus-5-5", "strong", 0, "suggested", "manual"],
    ]);
  });

  it("derives each level's launch model from confirmed models only, following the saved provider order", async () => {
    const fake = fakeGridDeps({ rows: [entry(CLAUDE, "claude-sonnet-5-5", "cheap")] });
    fake.bindings.set(`${HOST_ID}:cheap`, { providerInstanceId: CLAUDE, model: "claude-sonnet-5-5" });

    await saveModelLevelGrid(fake.deps, {
      hostId: HOST_ID,
      providerOrder: [CODEX, CLAUDE],
      entries: [
        { providerInstanceId: CLAUDE, model: "claude-haiku-5-5", levelKey: "standard", status: "confirmed" },
        { providerInstanceId: CODEX, model: "gpt-5-codex", levelKey: "standard", status: "confirmed" },
        { providerInstanceId: CLAUDE, model: "claude-opus-5-5", levelKey: "strong", status: "suggested" },
      ],
    });

    expect(fake.order()).toEqual([CODEX, CLAUDE]);
    expect(Object.fromEntries(fake.bindings)).toEqual({
      [`${HOST_ID}:standard`]: { providerInstanceId: CODEX, model: "gpt-5-codex" },
    });
  });

  it("refuses an unknown level or host without writing anything", async () => {
    const fake = fakeGridDeps({ rows: [entry(CLAUDE, "claude-opus-5-5", "strong")] });

    await expect(
      saveModelLevelGrid(fake.deps, {
        hostId: HOST_ID,
        entries: [{ providerInstanceId: CLAUDE, model: "claude-opus-5-5", levelKey: "galaxy", status: "confirmed" }],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(saveModelLevelGrid(fake.deps, { hostId: "other-host", entries: [] })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fake.rows()).toHaveLength(1);
  });
});
