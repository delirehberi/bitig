import { describe, expect, it, vi } from "vitest";
import type { ModelLevelSuggestionOutcome } from "./model-level-router";
import type { RunProfileRouter } from "./router";
import { suggestModelLevels } from "./model-level-suggest";
import { CLAUDE, CODEX, GEMINI, HOST_ID, entry, fakeGridDeps } from "./test-helpers/model-level-fakes";

function routerAnswering(outcome: ModelLevelSuggestionOutcome) {
  const suggestModelLevels = vi.fn<NonNullable<RunProfileRouter["suggestModelLevels"]>>().mockResolvedValue(outcome);
  const router: RunProfileRouter = {
    suggest: () => Promise.reject(new Error("not used")),
    suggestModelLevels,
  };
  return { router, suggestModelLevels };
}

describe("suggestModelLevels", () => {
  it("suggests known families by rule and asks the router only about the rest", async () => {
    const fake = fakeGridDeps();
    const { router, suggestModelLevels: ask } = routerAnswering({
      ok: true,
      suggestions: [{ providerInstanceId: GEMINI, model: "gemini-4-hydrogen", levelKey: "cheap", confidence: 0.8 }],
    });

    const result = await suggestModelLevels({ ...fake.deps, router: { ok: true, router } }, HOST_ID);

    expect(ask).toHaveBeenCalledWith(
      [
        {
          providerInstanceId: GEMINI,
          model: "gemini-4-hydrogen",
          driverKind: "antigravity",
          label: undefined,
          efforts: ["low", "high"],
        },
      ],
      expect.objectContaining({ levels: expect.any(Array) as unknown }),
    );
    expect(result.added).toEqual({ rule: 3, router: 1 });
    expect(result.unplaced).toEqual([]);
    expect(fake.rows().map((row) => [row.model, row.levelKey, row.status, row.source])).toEqual([
      ["claude-opus-5-5", "strong", "suggested", "rule"],
      ["claude-haiku-5-5", "cheap", "suggested", "rule"],
      ["gpt-5-codex", "standard", "suggested", "rule"],
      ["gemini-4-hydrogen", "cheap", "suggested", "router"],
    ]);
    expect(fake.bindings.size).toBe(0);
  });

  it("never re-suggests mapped or rejected models and ranks new suggestions after existing ones", async () => {
    const fake = fakeGridDeps({
      rows: [
        entry(CLAUDE, "claude-opus-5-5", "strong", { hostId: null }),
        entry(CLAUDE, "claude-haiku-5-5", "cheap", { status: "rejected" }),
        entry(GEMINI, "gemini-4-hydrogen", "standard"),
      ],
    });
    const { router, suggestModelLevels: ask } = routerAnswering({ ok: true, suggestions: [] });

    const result = await suggestModelLevels({ ...fake.deps, router: { ok: true, router } }, HOST_ID);

    expect(ask).not.toHaveBeenCalled();
    expect(result.added).toEqual({ rule: 1, router: 0 });
    expect(fake.rows().find((row) => row.model === "gpt-5-codex")).toMatchObject({
      levelKey: "standard",
      rank: 1,
      status: "suggested",
    });
    expect(fake.rows().filter((row) => row.hostId === HOST_ID && row.model === "claude-opus-5-5")).toEqual([]);
  });

  it("leaves models the router cannot place unmapped and says why", async () => {
    const fake = fakeGridDeps();

    const result = await suggestModelLevels(
      { ...fake.deps, router: { ok: false, failure: { reason: "router_disabled" } } },
      HOST_ID,
    );

    expect(result.unplaced).toEqual([`${GEMINI}/gemini-4-hydrogen`]);
    expect(result.routerFailure).toBe("router_disabled");
    expect(result.added).toEqual({ rule: 3, router: 0 });
  });

  it("fails when the catalog cannot be loaded, since there is nothing to suggest from", async () => {
    const fake = fakeGridDeps({ catalog: new Error("host offline"), rows: [entry(CODEX, "gpt-5-codex", "standard")] });

    await expect(
      suggestModelLevels({ ...fake.deps, router: { ok: false, failure: { reason: "router_disabled" } } }, HOST_ID),
    ).rejects.toThrow("host offline");
    expect(fake.rows()).toHaveLength(1);
  });
});
