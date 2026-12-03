import { describe, expect, it } from "vitest";
import { RUN_LEVEL_KEY_PATTERN } from "@bitig/core";
import { draftsFromServer, levelKeyFromLabel, removedKeys, toSaveInput, validateDrafts } from "./run-levels-draft";

describe("run levels draft (#BIT-188)", () => {
  it("derives a valid, unused key from a label", () => {
    expect(levelKeyFromLabel("Very Strong!", new Set())).toBe("very-strong");
    expect(levelKeyFromLabel("Cheap", new Set(["cheap", "cheap-2"]))).toBe("cheap-3");
    expect(levelKeyFromLabel("  ***  ", new Set())).toBe("level");
    const long = levelKeyFromLabel("a".repeat(80), new Set(["a".repeat(64)]));
    expect(long).toMatch(RUN_LEVEL_KEY_PATTERN);
    expect(long.length).toBeLessThanOrEqual(64);
  });

  it("orders rows by level order", () => {
    const drafts = draftsFromServer([
      { key: "strong", label: "Strong", description: "Hard", order: 1 },
      { key: "cheap", label: "Cheap", description: "Easy", order: 0 },
    ]);
    expect(drafts.map((d) => d.key)).toEqual(["cheap", "strong"]);
  });

  it("builds the save body with keys for new rows, row order and replacements, and no models", () => {
    const { input, keys } = toSaveInput(
      [
        { rowId: "new:1", key: undefined, label: "Strong", description: " New " },
        { rowId: "saved:strong", key: "strong", label: "Deep", description: "Hard" },
      ],
      { cheap: "strong" },
    );
    expect(keys).toEqual(["strong-2", "strong"]);
    expect(input).toEqual({
      levels: [
        { key: "strong-2", label: "Strong", description: "New", order: 0 },
        { key: "strong", label: "Deep", description: "Hard", order: 1 },
      ],
      replacementKeys: { cheap: "strong" },
    });
  });

  it("reports removed keys and blocks saves without a name or description", () => {
    const row = { rowId: "saved:a", key: "a", label: "A", description: "d" };
    expect(removedKeys(["a", "b"], [row])).toEqual(["b"]);
    expect(validateDrafts([])).toMatch(/at least one/i);
    expect(validateDrafts([{ ...row, label: " " }])).toMatch(/needs a name/i);
    expect(validateDrafts([{ ...row, description: "" }])).toMatch(/router reads it/i);
    expect(validateDrafts([row])).toBeUndefined();
  });
});
