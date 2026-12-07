import { describe, expect, it } from "vitest";
import {
  DEFAULT_RUN_LEVELS,
  RunLevelMapSchema,
  RunLevelSchema,
  TaskRunProfileSchema,
  UpsertTaskRunProfileInputSchema,
  ValidationError,
  canOverwriteRunProfile,
  nextLevelUp,
  parseRunLevel,
  parseRunLevelMap,
  parseTaskRunProfile,
  sortRunLevels,
  type RunLevel,
  type T3ModelSelection,
} from "../index";

const CHEAP_MODEL: T3ModelSelection = {
  providerInstanceId: "prov-claude",
  model: "claude-haiku-4-5",
  options: [{ id: "effort", value: "low" }],
};

const STANDARD_MODEL: T3ModelSelection = {
  providerInstanceId: "prov-claude",
  model: "claude-sonnet-4-6",
  options: [{ id: "effort", value: "medium" }],
};

const STRONG_MODEL: T3ModelSelection = {
  providerInstanceId: "prov-claude",
  model: "claude-opus-4-7",
  options: [{ id: "effort", value: "high" }],
};

describe("RunLevel, RunLevelMap and DEFAULT_RUN_LEVELS", () => {
  it("validates DEFAULT_RUN_LEVELS against RunLevelMapSchema", () => {
    const parsed = RunLevelMapSchema.parse(DEFAULT_RUN_LEVELS);
    expect(parsed.map((l) => l.key)).toEqual(["cheap", "standard", "strong"]);
    expect(parsed.map((l) => l.order)).toEqual([0, 1, 2]);
    expect(parsed.every((l) => l.description.length > 0)).toBe(true);
    expect(parsed.every((l) => l.selection === undefined)).toBe(true);
  });

  it("normalizes level keys and accepts custom organisation levels", () => {
    const custom = parseRunLevel({
      key: "  UI-Specialist_2 ",
      label: " UI Specialist ",
      description: " Use for frontend tasks ",
      order: 5,
      selection: STRONG_MODEL,
    });
    expect(custom).toEqual({
      key: "ui-specialist_2",
      label: "UI Specialist",
      description: "Use for frontend tasks",
      order: 5,
      selection: STRONG_MODEL,
    });
  });

  it("rejects invalid level keys and duplicate keys in RunLevelMap", () => {
    expect(() =>
      parseRunLevel({
        key: "-bad-key-",
        label: "Bad",
        description: "Desc",
        order: 0,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      RunLevelSchema.parse({
        key: "bad spaces",
        label: "Bad",
        description: "Desc",
        order: 0,
      }),
    ).toThrow();

    expect(() =>
      parseRunLevelMap([
        { key: "cheap", label: "Cheap 1", description: "One", order: 0 },
        { key: "CHEAP", label: "Cheap 2", description: "Two", order: 1 },
      ]),
    ).toThrow(ValidationError);
  });

  it("sorts levels by order and finds nextLevelUp across reordered levels", () => {
    const reordered: RunLevel[] = [
      { key: "ultra", label: "Ultra", description: "Highest", order: 30, selection: STRONG_MODEL },
      { key: "fast", label: "Fast", description: "Lowest", order: 5, selection: CHEAP_MODEL },
      { key: "balanced", label: "Balanced", description: "Middle", order: 15, selection: STANDARD_MODEL },
    ];

    expect(sortRunLevels(reordered).map((l) => l.key)).toEqual(["fast", "balanced", "ultra"]);
    expect(nextLevelUp(reordered, "fast")?.key).toBe("balanced");
    expect(nextLevelUp(reordered, "BALANCED")?.key).toBe("ultra");
    expect(nextLevelUp(reordered, "ultra")).toBeUndefined();
    expect(nextLevelUp(reordered, "nonexistent")).toBeUndefined();
    expect(nextLevelUp(reordered, "")).toBeUndefined();
  });
});

describe("TaskRunProfile schemas and overwrite rules", () => {
  it("parses TaskRunProfile and normalizes/deduplicates path globs", () => {
    const profile = parseTaskRunProfile({
      level: " Standard ",
      selection: STANDARD_MODEL,
      touches: ["./packages/core/src/**", "/packages/core/src/", "packages\\core\\src\\**", "apps/worker/src/index.ts"],
      parallelSafe: true,
      source: "manual",
      reason: "  Picked by Emre ",
      confidence: 0.92,
    });

    expect(profile).toEqual({
      level: "standard",
      selection: STANDARD_MODEL,
      touches: ["packages/core/src/**", "packages/core/src", "apps/worker/src/index.ts"],
      parallelSafe: true,
      source: "manual",
      reason: "Picked by Emre",
      confidence: 0.92,
    });
  });

  it("defaults source to agent in UpsertTaskRunProfileInputSchema and rejects '..' segments or invalid confidence", () => {
    const parsed = UpsertTaskRunProfileInputSchema.parse({
      level: "cheap",
      touches: ["packages/core/**"],
      parallelSafe: true,
    });
    expect(parsed.source).toBe("agent");

    expect(() =>
      TaskRunProfileSchema.parse({
        source: "agent",
        touches: ["packages/../secret/**"],
      }),
    ).toThrow();

    expect(() =>
      TaskRunProfileSchema.parse({
        source: "router",
        confidence: 1.5,
      }),
    ).toThrow();
  });

  it("enforces manual > agent > router overwrite precedence", () => {
    expect(canOverwriteRunProfile(null, "router")).toBe(true);
    expect(canOverwriteRunProfile({ source: "router" }, "router")).toBe(true);
    expect(canOverwriteRunProfile({ source: "router" }, "agent")).toBe(true);
    expect(canOverwriteRunProfile({ source: "router" }, "manual")).toBe(true);
    expect(canOverwriteRunProfile({ source: "agent" }, "router")).toBe(false);
    expect(canOverwriteRunProfile({ source: "agent" }, "agent")).toBe(true);
    expect(canOverwriteRunProfile({ source: "agent" }, "manual")).toBe(true);
    expect(canOverwriteRunProfile({ source: "manual" }, "router")).toBe(false);
    expect(canOverwriteRunProfile({ source: "manual" }, "agent")).toBe(false);
    expect(canOverwriteRunProfile({ source: "manual" }, "manual")).toBe(true);
  });
});
