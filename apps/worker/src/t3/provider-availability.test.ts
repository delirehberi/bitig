import type { ModelLevelEntry, ProviderHealthEntry } from "@bitig/storage-d1";
import type { ResolvedRunSelection, RunLevel, RuntimeModel } from "@bitig/core";
import { describe, expect, it, vi } from "vitest";
import {
  ProvidersUnavailableError,
  applyProviderAvailability,
  type ProviderAvailabilityStore,
} from "./provider-availability";

const HOST_ID = "build-host";
const PROJECT_ID = "project-1";
const NOW = Date.parse("2026-12-03T06:00:00.000Z");
const RESET = "2026-12-03T11:00:00.000Z";
const CLAUDE = "claudeAgent";
const CODEX = "codex";

const LEVELS: RunLevel[] = [
  { key: "standard", label: "Standard", description: "s", order: 0 },
  { key: "strong", label: "Strong", description: "x", order: 1 },
];

const OPUS = { providerInstanceId: CLAUDE, model: "claude-opus", options: [{ id: "effort", value: "high" }] };

const LEVEL_RESOLVED: ResolvedRunSelection = {
  selection: OPUS,
  source: "profile_level",
  levelKey: "strong",
  skipped: [],
};

const CATALOG: RuntimeModel[] = [
  {
    providerInstanceId: CODEX,
    model: "gpt-codex-max",
    options: [{ id: "reasoningEffort", values: ["medium", "high"] }],
  },
];

function modelLevel(providerInstanceId: string, model: string, levelKey: string): ModelLevelEntry {
  return {
    hostId: HOST_ID,
    providerInstanceId,
    model,
    options: null,
    levelKey,
    rank: 0,
    status: "confirmed",
    source: "manual",
  };
}

function limited(providerInstanceId: string): ProviderHealthEntry {
  return {
    hostId: HOST_ID,
    providerInstanceId,
    pool: "",
    status: "limited",
    since: "2026-12-03T05:00:00.000Z",
    until: RESET,
    untilSource: "parsed",
    reason: null,
  };
}

function fakeStore(options: {
  health?: ProviderHealthEntry[] | Error;
  modelLevels?: ModelLevelEntry[];
  defaultRunLevel?: string;
}) {
  const health = options.health ?? [];
  const store = {
    listRunLevels: vi.fn<ProviderAvailabilityStore["listRunLevels"]>().mockResolvedValue(LEVELS),
    getProjectRunSettings: vi
      .fn<ProviderAvailabilityStore["getProjectRunSettings"]>()
      .mockResolvedValue(
        options.defaultRunLevel
          ? { projectId: PROJECT_ID, defaultRunLevel: options.defaultRunLevel, serialPaths: [], maxParallelChildren: 3 }
          : undefined,
      ),
    providerFailover: {
      listActiveProviderHealth: vi
        .fn<ProviderAvailabilityStore["providerFailover"]["listActiveProviderHealth"]>()
        .mockImplementation(() => (health instanceof Error ? Promise.reject(health) : Promise.resolve(health))),
      listModelLevels: vi
        .fn<ProviderAvailabilityStore["providerFailover"]["listModelLevels"]>()
        .mockResolvedValue(options.modelLevels ?? []),
      getHostProviderOrder: vi
        .fn<ProviderAvailabilityStore["providerFailover"]["getHostProviderOrder"]>()
        .mockImplementation((_hostId, providers) => Promise.resolve(providers.map((p) => p.providerInstanceId))),
    },
  };
  return store;
}

describe("applyProviderAvailability (#BIT-295)", () => {
  it("keeps the resolved selection and loads nothing else while its provider is available", async () => {
    const store = fakeStore({ health: [limited(CODEX)] });
    const loadCatalog = vi.fn(() => Promise.resolve(CATALOG));

    const result = await applyProviderAvailability(store, {
      hostId: HOST_ID,
      projectId: PROJECT_ID,
      resolved: LEVEL_RESOLVED,
      now: NOW,
      loadCatalog,
    });

    expect(result).toBe(LEVEL_RESOLVED);
    expect(loadCatalog).not.toHaveBeenCalled();
    expect(store.providerFailover.listModelLevels).not.toHaveBeenCalled();
  });

  it("swaps a limited provider for the next one at the same level, carrying effort", async () => {
    const store = fakeStore({
      health: [limited(CLAUDE)],
      modelLevels: [modelLevel(CLAUDE, "claude-opus", "strong"), modelLevel(CODEX, "gpt-codex-max", "strong")],
    });

    const result = await applyProviderAvailability(store, {
      hostId: HOST_ID,
      projectId: PROJECT_ID,
      resolved: LEVEL_RESOLVED,
      now: NOW,
      loadCatalog: () => Promise.resolve(CATALOG),
    });

    expect(result.selection).toEqual({
      providerInstanceId: CODEX,
      model: "gpt-codex-max",
      options: [{ id: "reasoningEffort", value: "high" }],
    });
    expect(result.levelKey).toBe("strong");
    expect(result.source).toBe("profile_level");
    expect(result.skippedReason).toContain(`${CLAUDE} is limited until ${RESET}`);
  });

  it("gives an unmapped manual pick the project's default level", async () => {
    const store = fakeStore({
      health: [limited(CLAUDE)],
      modelLevels: [modelLevel(CODEX, "gpt-codex", "standard")],
      defaultRunLevel: "standard",
    });

    const result = await applyProviderAvailability(store, {
      hostId: HOST_ID,
      projectId: PROJECT_ID,
      resolved: {
        selection: { providerInstanceId: CLAUDE, model: "claude-unmapped" },
        source: "explicit",
        skipped: [],
      },
      now: NOW,
    });

    expect(result.selection).toEqual({ providerInstanceId: CODEX, model: "gpt-codex" });
    expect(result.levelKey).toBe("standard");
  });

  it("refuses the launch with the earliest reset when no provider at the level is free", async () => {
    const store = fakeStore({
      health: [limited(CLAUDE), limited(CODEX)],
      modelLevels: [modelLevel(CLAUDE, "claude-opus", "strong"), modelLevel(CODEX, "gpt-codex-max", "strong")],
    });

    const launch = applyProviderAvailability(store, {
      hostId: HOST_ID,
      projectId: PROJECT_ID,
      resolved: LEVEL_RESOLVED,
      now: NOW,
    });

    await expect(launch).rejects.toBeInstanceOf(ProvidersUnavailableError);
    await expect(launch).rejects.toMatchObject({ levelKey: "strong", until: RESET });
  });

  it("refuses a manual pick on a limited provider when the model has no level to substitute from", async () => {
    const store = fakeStore({ health: [limited(CLAUDE)] });

    await expect(
      applyProviderAvailability(store, {
        hostId: HOST_ID,
        projectId: PROJECT_ID,
        resolved: {
          selection: { providerInstanceId: CLAUDE, model: "claude-unmapped" },
          source: "explicit",
          skipped: [],
        },
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(ProvidersUnavailableError);
  });

  it("launches unchanged while the provider_health table is not migrated yet", async () => {
    const store = fakeStore({ health: new Error("D1_ERROR: no such table: provider_health") });

    const result = await applyProviderAvailability(store, {
      hostId: HOST_ID,
      projectId: PROJECT_ID,
      resolved: LEVEL_RESOLVED,
      now: NOW,
    });

    expect(result).toBe(LEVEL_RESOLVED);
  });

  it("resolves a level mapped only in model_levels and skips limited providers", async () => {
    const store = fakeStore({
      health: [limited(CLAUDE)],
      modelLevels: [modelLevel(CLAUDE, "claude-opus", "strong"), modelLevel(CODEX, "gpt-codex-max", "strong")],
    });
    const unmappedResolved: ResolvedRunSelection = {
      source: "default",
      skipped: [{ rule: "profile_level", levelKey: "strong", reason: "unmapped_level", message: "No model mapped" }],
      skippedReason: "No model mapped",
    };

    const result = await applyProviderAvailability(store, {
      hostId: HOST_ID,
      projectId: PROJECT_ID,
      resolved: unmappedResolved,
      now: NOW,
    });

    expect(result.selection).toEqual({ providerInstanceId: CODEX, model: "gpt-codex-max" });
    expect(result.source).toBe("profile_level");
    expect(result.levelKey).toBe("strong");
    expect(result.skipped).toEqual([]);
  });

  it("infers provider family from model name offline when provider instance ID is custom", async () => {
    const store = fakeStore({
      health: [limited(CLAUDE)],
      modelLevels: [modelLevel(CLAUDE, "claude-opus", "strong"), modelLevel("work-account", "gpt-codex-max", "strong")],
    });

    const result = await applyProviderAvailability(store, {
      hostId: HOST_ID,
      projectId: PROJECT_ID,
      resolved: LEVEL_RESOLVED,
      now: NOW,
    });

    expect(result.selection).toEqual({ providerInstanceId: "work-account", model: "gpt-codex-max" });
  });
});
