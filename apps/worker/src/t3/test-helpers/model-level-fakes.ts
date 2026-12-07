import {
  buildDefaultProviderOrder,
  type HostProviderInstance,
  type RunLevel,
  type RuntimeModel,
  type T3ModelSelection,
} from "@bitig/core";
import type { ModelLevelEntry, ReplaceModelLevelEntry, T3ConnectionRecord } from "@bitig/storage-d1";
import type { ModelLevelGridDeps } from "../model-level-grid";

export const HOST_ID = "build-host";
const NOW = Date.parse("2026-12-03T06:00:00.000Z");
export const CLAUDE = "claudeAgent";
export const CODEX = "codex";
export const GEMINI = "antigravity";

const HOST_CONNECTION: T3ConnectionRecord = {
  id: HOST_ID,
  orgId: "org-1",
  label: "Build host",
  kind: "user",
  projectsRoot: "~/www",
  mcpUrl: "https://t3.example.test/mcp",
  issuer: "https://t3.example.test",
  clientId: "client-1",
  encryptedAccessToken: "ciphertext",
  tokenIv: "iv",
  scope: "mcp",
  expiresAt: NOW,
  connectedAt: NOW,
  updatedAt: NOW,
  maxParallelRuns: null,
};

export const LEVELS: RunLevel[] = [
  { key: "cheap", label: "Cheap", description: "Small edits", order: 0 },
  { key: "standard", label: "Standard", description: "Everyday work", order: 1 },
  { key: "strong", label: "Strong", description: "Hard work", order: 2 },
];

const CATALOG: RuntimeModel[] = [
  { providerInstanceId: CLAUDE, driverKind: "claudeAgent", model: "claude-opus-5-5" },
  { providerInstanceId: CLAUDE, driverKind: "claudeAgent", model: "claude-haiku-5-5" },
  { providerInstanceId: CODEX, driverKind: "codex", model: "gpt-5-codex" },
  {
    providerInstanceId: GEMINI,
    driverKind: "antigravity",
    model: "gemini-4-hydrogen",
    options: [{ id: "thinking_level", values: ["low", "high"] }],
  },
];

export function entry(
  providerInstanceId: string,
  model: string,
  levelKey: string,
  overrides: Partial<ModelLevelEntry> = {},
): ModelLevelEntry {
  return {
    hostId: HOST_ID,
    providerInstanceId,
    model,
    options: null,
    levelKey,
    rank: 0,
    status: "confirmed",
    source: "manual",
    ...overrides,
  };
}

/** In-memory stand-ins for the T3 and provider-failover stores, recording level model writes. */
export function fakeGridDeps(
  options: { rows?: ModelLevelEntry[]; catalog?: RuntimeModel[] | Error; providerOrder?: string[] } = {},
) {
  let rows = [...(options.rows ?? [])];
  let savedOrder = options.providerOrder ?? [];
  const bindings = new Map<string, T3ModelSelection>();
  const bindingKey = (levelKey: string, hostId: string | null | undefined) => `${hostId ?? ""}:${levelKey}`;
  const deps: ModelLevelGridDeps = {
    store: {
      listRunLevels: () => Promise.resolve(LEVELS),
      getConnection: (hostId) => Promise.resolve(hostId === HOST_ID ? HOST_CONNECTION : undefined),
      setRunLevelModel: (input) => {
        bindings.set(bindingKey(input.levelKey, input.hostId), input.selection);
        return Promise.resolve({
          levelKey: input.levelKey,
          hostId: input.hostId ?? null,
          selection: input.selection,
          updatedAt: "",
        });
      },
      deleteRunLevelModel: (levelKey, hostId) => Promise.resolve(bindings.delete(bindingKey(levelKey, hostId))),
    },
    failover: {
      listModelLevelScope: (hostId) => Promise.resolve(rows.filter((row) => row.hostId === hostId)),
      replaceModelLevels: (hostId, entries: readonly ReplaceModelLevelEntry[]) => {
        rows = [
          ...rows.filter((row) => row.hostId !== hostId),
          ...entries.map((item) => ({ ...item, hostId, options: item.options ?? null })),
        ];
        return Promise.resolve();
      },
      getHostProviderOrder: (_hostId, providers: readonly HostProviderInstance[]) =>
        Promise.resolve(savedOrder.length > 0 ? savedOrder : buildDefaultProviderOrder(providers)),
      saveHostProviderOrder: (_hostId, order) => {
        savedOrder = [...order];
        return Promise.resolve();
      },
    },
    loadCatalog: () =>
      options.catalog instanceof Error ? Promise.reject(options.catalog) : Promise.resolve(options.catalog ?? CATALOG),
    routerEnabled: true,
    now: () => NOW,
  };
  return { deps, rows: () => rows, bindings, order: () => savedOrder };
}
