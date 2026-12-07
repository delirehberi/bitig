import {
  NotFoundError,
  ValidationError,
  buildDefaultProviderOrder,
  inferProviderFamily,
  modelLevelEntryKey,
  sortRunLevels,
  type HostProviderInstance,
  type ModelLevelGrid,
  type ModelLevelGridEntry,
  type ModelLevelGridProvider,
  type RunLevel,
  type RuntimeModel,
  type SaveModelLevelGridInput,
  type T3ModelSelection,
} from "@bitig/core";
import type { D1ProviderFailoverStore, ModelLevelEntry, ReplaceModelLevelEntry, T3D1Store } from "@bitig/storage-d1";
import { ignoreMissingT3Table } from "./provider-availability";

/** What the Settings grid (BIT-296) reads and writes. */
export interface ModelLevelGridDeps {
  readonly store: Pick<T3D1Store, "listRunLevels" | "getConnection" | "setRunLevelModel" | "deleteRunLevelModel">;
  readonly failover: Pick<
    D1ProviderFailoverStore,
    "listModelLevelScope" | "replaceModelLevels" | "getHostProviderOrder" | "saveHostProviderOrder"
  >;
  /** A scope's model catalog: one host's, or every host's for the default scope (`null`). */
  readonly loadCatalog: (hostId: string | null) => Promise<RuntimeModel[]>;
  readonly routerEnabled: boolean;
  /** Epoch milliseconds. */
  readonly now: () => number;
}

interface CatalogResult {
  readonly catalog: RuntimeModel[];
  readonly catalogError?: string | undefined;
}

function toGridEntry(entry: ModelLevelEntry, inherited: boolean): ModelLevelGridEntry {
  return {
    providerInstanceId: entry.providerInstanceId,
    model: entry.model,
    options: entry.options,
    levelKey: entry.levelKey,
    rank: entry.rank,
    status: entry.status,
    source: entry.source,
    inherited,
  };
}

/** The host's own rows, plus each org-wide default it does not override; ordered by level, then rank. */
function mergeScopes(
  levels: readonly RunLevel[],
  own: readonly ModelLevelEntry[],
  defaults: readonly ModelLevelEntry[],
): ModelLevelGridEntry[] {
  const ownKeys = new Set(own.map((entry) => modelLevelEntryKey(entry)));
  const merged = [
    ...own.map((entry) => toGridEntry(entry, false)),
    ...defaults.filter((entry) => !ownKeys.has(modelLevelEntryKey(entry))).map((entry) => toGridEntry(entry, true)),
  ];
  const position = new Map(sortRunLevels(levels).map((level, index) => [level.key, index]));
  const levelIndex = (key: string): number => position.get(key) ?? Number.MAX_SAFE_INTEGER;
  return merged.sort(
    (left, right) =>
      levelIndex(left.levelKey) - levelIndex(right.levelKey) ||
      left.rank - right.rank ||
      left.model.localeCompare(right.model),
  );
}

function gridProviders(
  catalog: readonly RuntimeModel[],
  entries: readonly ModelLevelGridEntry[],
): ModelLevelGridProvider[] {
  const providers = new Map<string, ModelLevelGridProvider>();
  for (const model of catalog) {
    if (providers.has(model.providerInstanceId)) continue;
    providers.set(model.providerInstanceId, {
      providerInstanceId: model.providerInstanceId,
      family: inferProviderFamily(model.providerInstanceId, model.driverKind),
    });
  }
  for (const entry of entries) {
    if (providers.has(entry.providerInstanceId)) continue;
    providers.set(entry.providerInstanceId, {
      providerInstanceId: entry.providerInstanceId,
      family: inferProviderFamily(entry.providerInstanceId, entry.model),
    });
  }
  return [...providers.values()];
}

function knownFamilies(providers: readonly ModelLevelGridProvider[]): HostProviderInstance[] {
  return providers.flatMap((provider) =>
    provider.family ? [{ providerInstanceId: provider.providerInstanceId, family: provider.family }] : [],
  );
}

/** Loads a scope's catalog without failing the grid: an offline host still shows its saved mappings. */
async function loadScopeCatalog(
  deps: Pick<ModelLevelGridDeps, "loadCatalog">,
  hostId: string | null,
): Promise<CatalogResult> {
  try {
    return { catalog: await deps.loadCatalog(hostId) };
  } catch (error) {
    console.warn("loading the model catalog for the model level grid failed", error);
    return {
      catalog: [],
      catalogError: error instanceof Error ? error.message : "The model catalog could not be loaded.",
    };
  }
}

/** Everything the Settings grid shows for one scope: a host, or the org-wide default (`hostId: null`). */
export async function loadModelLevelGrid(
  deps: ModelLevelGridDeps,
  hostId: string | null,
  catalogResult?: CatalogResult,
): Promise<ModelLevelGrid> {
  const [levels, own, defaults, catalog] = await Promise.all([
    deps.store.listRunLevels(hostId ? { hostId } : undefined),
    ignoreMissingT3Table(deps.failover.listModelLevelScope(hostId), []),
    hostId ? ignoreMissingT3Table(deps.failover.listModelLevelScope(null), []) : Promise.resolve([]),
    catalogResult ?? loadScopeCatalog(deps, hostId),
  ]);
  const entries = mergeScopes(levels, own, defaults);
  const providers = gridProviders(catalog.catalog, entries);
  const providerOrder = hostId
    ? await ignoreMissingT3Table(deps.failover.getHostProviderOrder(hostId, knownFamilies(providers)), [])
    : [];
  return {
    hostId,
    levels: sortRunLevels(levels),
    entries,
    catalog: catalog.catalog,
    ...(catalog.catalogError ? { catalogError: catalog.catalogError } : {}),
    providers,
    providerOrder,
    routerEnabled: deps.routerEnabled,
  };
}

/**
 * Each level's launch model: the first confirmed model along the provider order, lowest rank first,
 * matching what `pickAvailableModel` takes when every provider is free. A confirmed model whose provider
 * is outside the chain is used only when no provider in the chain has one.
 */
export function topConfirmedModels(
  levels: readonly RunLevel[],
  entries: readonly ModelLevelGridEntry[],
  providerOrder: readonly string[],
): Map<string, T3ModelSelection> {
  const order =
    providerOrder.length > 0 ? providerOrder : buildDefaultProviderOrder(knownFamilies(gridProviders([], entries)));
  const result = new Map<string, T3ModelSelection>();
  for (const level of levels) {
    const confirmed = entries
      .filter((entry) => entry.status === "confirmed" && entry.levelKey === level.key)
      .sort((left, right) => left.rank - right.rank || left.model.localeCompare(right.model));
    const top =
      order.map((provider) => confirmed.find((entry) => entry.providerInstanceId === provider)).find(Boolean) ??
      confirmed[0];
    if (!top) continue;
    result.set(level.key, {
      providerInstanceId: top.providerInstanceId,
      model: top.model,
      ...(top.options && top.options.length > 0 ? { options: top.options } : {}),
    });
  }
  return result;
}

/**
 * Keeps `run_level_models` (the model a level launches with) derived from the grid for one scope, so
 * the grid replaces the single model per level. A level with no confirmed model loses its binding in
 * this scope; on a host, the org-wide binding then applies again.
 */
async function syncLevelBindings(deps: ModelLevelGridDeps, grid: ModelLevelGrid, now: number): Promise<void> {
  const top = topConfirmedModels(grid.levels, grid.entries, grid.providerOrder);
  for (const level of grid.levels) {
    const selection = top.get(level.key);
    if (selection) {
      await deps.store.setRunLevelModel({ levelKey: level.key, hostId: grid.hostId, selection, now });
    } else {
      await deps.store.deleteRunLevelModel(level.key, grid.hostId);
    }
  }
}

/** Rows for one scope from the grid's entries: rank is the position within the level; sources are kept. */
function toScopeRows(
  entries: readonly SaveModelLevelGridInput["entries"][number][],
  previous: readonly ModelLevelGridEntry[],
): ReplaceModelLevelEntry[] {
  const previousByKey = new Map(previous.map((entry) => [modelLevelEntryKey(entry), entry]));
  const nextRank = new Map<string, number>();
  return entries.map((entry) => {
    const rank = nextRank.get(entry.levelKey) ?? 0;
    nextRank.set(entry.levelKey, rank + 1);
    const before = previousByKey.get(modelLevelEntryKey(entry));
    // A suggestion keeps its rule or router source when a person confirms it where it was suggested.
    const source = before?.levelKey === entry.levelKey ? before.source : "manual";
    return {
      providerInstanceId: entry.providerInstanceId,
      model: entry.model,
      options: entry.options ?? null,
      levelKey: entry.levelKey,
      rank,
      status: entry.status,
      source,
    };
  });
}

/**
 * Saves one scope of the grid (BIT-296): replaces its mappings, saves the host's provider order, and
 * re-derives the scope's level models. Owners only; the route checks the role.
 */
export async function saveModelLevelGrid(
  deps: ModelLevelGridDeps,
  input: SaveModelLevelGridInput,
): Promise<ModelLevelGrid> {
  const { hostId } = input;
  if (hostId && !(await deps.store.getConnection(hostId))) {
    throw new NotFoundError("t3_host", hostId);
  }
  const before = await loadModelLevelGrid(deps, hostId, { catalog: [] });
  const levelKeys = new Set(before.levels.map((level) => level.key));
  const unknown = input.entries.find((entry) => !levelKeys.has(entry.levelKey));
  if (unknown) {
    throw new ValidationError("modelLevels", [
      {
        code: "custom",
        path: ["entries"],
        message: `Run level "${unknown.levelKey}" does not exist.`,
        input: unknown.levelKey,
      },
    ]);
  }

  const now = deps.now();
  await deps.failover.replaceModelLevels(hostId, toScopeRows(input.entries, before.entries), now);
  if (hostId && input.providerOrder) {
    await deps.failover.saveHostProviderOrder(hostId, input.providerOrder, now);
  }
  const catalog = await loadScopeCatalog(deps, hostId);
  const saved = await loadModelLevelGrid(deps, hostId, catalog);
  await syncLevelBindings(deps, saved, now);
  return saved;
}
