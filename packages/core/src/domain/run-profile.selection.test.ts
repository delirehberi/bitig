import { describe, expect, it } from "vitest";
import { resolveRunSelection, type RunLevel, type T3ModelSelection } from "../index";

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

const MAPPED_LEVELS: readonly RunLevel[] = [
  {
    key: "cheap",
    label: "Cheap",
    description: "Small copy or config tweaks",
    order: 0,
    selection: CHEAP_MODEL,
  },
  {
    key: "standard",
    label: "Standard",
    description: "Standard feature work",
    order: 1,
    selection: STANDARD_MODEL,
  },
  {
    key: "strong",
    label: "Strong",
    description: "Complex architecture and UI",
    order: 2,
    selection: STRONG_MODEL,
  },
];

describe("resolveRunSelection", () => {
  const EXPLICIT_CALL_MODEL: T3ModelSelection = {
    providerInstanceId: "prov-codex",
    model: "gpt-5.4",
    options: [{ id: "effort", value: "high" }],
  };

  const PROFILE_OVERRIDE_MODEL: T3ModelSelection = {
    providerInstanceId: "prov-claude",
    model: "claude-opus-4-7",
  };

  it("follows strict precedence: explicit > explicitLevel > profile.selection > profile.level > projectDefaultLevel > default", () => {
    // 1. Explicit wins over everything
    const r1 = resolveRunSelection({
      explicit: EXPLICIT_CALL_MODEL,
      explicitLevel: "strong",
      profile: {
        level: "cheap",
        selection: PROFILE_OVERRIDE_MODEL,
        source: "manual",
      },
      projectDefaultLevel: "standard",
      levels: MAPPED_LEVELS,
    });
    expect(r1).toEqual({
      selection: EXPLICIT_CALL_MODEL,
      source: "explicit",
      skipped: [],
    });

    // 2. Explicit level in call wins over profile
    const r2 = resolveRunSelection({
      explicitLevel: "strong",
      profile: {
        level: "cheap",
        selection: PROFILE_OVERRIDE_MODEL,
        source: "manual",
      },
      projectDefaultLevel: "standard",
      levels: MAPPED_LEVELS,
    });
    expect(r2).toEqual({
      selection: STRONG_MODEL,
      source: "explicit_level",
      levelKey: "strong",
      skipped: [],
    });

    // 3. Profile explicit model override wins over profile level and project default
    const r3 = resolveRunSelection({
      profile: {
        level: "cheap",
        selection: PROFILE_OVERRIDE_MODEL,
        source: "manual",
      },
      projectDefaultLevel: "standard",
      levels: MAPPED_LEVELS,
    });
    expect(r3).toEqual({
      selection: PROFILE_OVERRIDE_MODEL,
      source: "profile_override",
      profileSource: "manual",
      skipped: [],
    });

    // 4. Profile level wins over project default level
    const r4 = resolveRunSelection({
      profile: {
        level: "cheap",
        source: "agent",
      },
      projectDefaultLevel: "standard",
      levels: MAPPED_LEVELS,
    });
    expect(r4).toEqual({
      selection: CHEAP_MODEL,
      source: "profile_level",
      levelKey: "cheap",
      profileSource: "agent",
      skipped: [],
    });

    // 4b. Profile level with router effort overrides or appends the effort option on the level's model
    const r4Effort = resolveRunSelection({
      profile: {
        level: "standard",
        effort: "high",
        source: "router",
      },
      levels: MAPPED_LEVELS,
    });
    expect(r4Effort).toEqual({
      selection: {
        providerInstanceId: "prov-claude",
        model: "claude-sonnet-4-6",
        options: [{ id: "effort", value: "high" }],
      },
      source: "profile_level",
      levelKey: "standard",
      profileSource: "router",
      skipped: [],
    });

    // 5. Project default level applies when task has no profile
    const r5 = resolveRunSelection({
      projectDefaultLevel: "standard",
      levels: MAPPED_LEVELS,
    });
    expect(r5).toEqual({
      selection: STANDARD_MODEL,
      source: "project_default_level",
      levelKey: "standard",
      skipped: [],
    });

    // 6. Falls back to default (undefined selection) when nothing is set
    const r6 = resolveRunSelection({
      levels: MAPPED_LEVELS,
    });
    expect(r6).toEqual({
      selection: undefined,
      source: "default",
      skipped: [],
    });
  });

  it("falls through unknown level keys and unmapped levels while recording skip reasons", () => {
    const partiallyMapped: RunLevel[] = [
      { key: "cheap", label: "Cheap", description: "Cheap", order: 0 }, // unmapped
      { key: "standard", label: "Standard", description: "Standard", order: 1, selection: STANDARD_MODEL },
    ];

    // Unknown profile level -> falls through to projectDefaultLevel
    const rUnknown = resolveRunSelection({
      profile: { level: "removed-tier", source: "router" },
      projectDefaultLevel: "standard",
      levels: partiallyMapped,
    });
    expect(rUnknown.selection).toEqual(STANDARD_MODEL);
    expect(rUnknown.source).toBe("project_default_level");
    expect(rUnknown.levelKey).toBe("standard");
    expect(rUnknown.skipped).toEqual([
      {
        rule: "profile_level",
        levelKey: "removed-tier",
        reason: "unknown_level",
        message: 'Level "removed-tier" (profile_level) does not exist in the organisation\'s run levels',
      },
    ]);
    expect(rUnknown.skippedReason).toContain("removed-tier");

    // Unmapped profile level + unknown project default -> falls through to T3 default
    const rUnmapped = resolveRunSelection({
      profile: { level: "cheap", source: "agent" },
      projectDefaultLevel: "missing-default",
      levels: partiallyMapped,
    });
    expect(rUnmapped.selection).toBeUndefined();
    expect(rUnmapped.source).toBe("default");
    expect(rUnmapped.skipped.map((s) => ({ rule: s.rule, reason: s.reason }))).toEqual([
      { rule: "profile_level", reason: "unmapped_level" },
      { rule: "project_default_level", reason: "unknown_level" },
    ]);
  });
});

describe("resolveRunSelection role default level (#BIT-231)", () => {
  it("applies the role's default level when the task has no profile level", () => {
    const resolved = resolveRunSelection({
      roleDefaultLevel: "strong",
      projectDefaultLevel: "cheap",
      levels: MAPPED_LEVELS,
    });
    expect(resolved).toEqual({
      selection: STRONG_MODEL,
      source: "role_default_level",
      levelKey: "strong",
      skipped: [],
    });
  });

  it("lets the task's own profile level win over the role's default level", () => {
    const resolved = resolveRunSelection({
      profile: { level: "cheap", source: "manual" },
      roleDefaultLevel: "strong",
      levels: MAPPED_LEVELS,
    });
    expect(resolved).toMatchObject({ selection: CHEAP_MODEL, source: "profile_level", levelKey: "cheap" });
  });
});
