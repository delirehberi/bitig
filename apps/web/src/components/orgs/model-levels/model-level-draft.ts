import {
  DEFAULT_PROVIDER_FAMILY_ORDER,
  modelLevelEntryKey,
  type ModelLevelGrid,
  type ModelLevelStatus,
  type RuntimeModel,
  type SaveModelLevelGridInput,
  type T3ModelSelectionOption,
} from "@bitig/core";

/** One model on a level in the grid being edited. `inherited` marks an untouched org-wide default. */
export interface DraftEntry {
  readonly key: string;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly options: T3ModelSelectionOption[] | null;
  readonly levelKey: string;
  readonly status: ModelLevelStatus;
  readonly inherited: boolean;
}

export interface ModelLevelDraft {
  readonly hostId: string | null;
  /** Ordered: within a level and provider, earlier entries rank higher. */
  readonly entries: readonly DraftEntry[];
  /** Grid columns, first to last. On a host the first `chainLength` are its failover chain. */
  readonly providers: readonly string[];
  readonly chainLength: number;
  readonly orderChanged: boolean;
}

export interface ModelRef {
  readonly providerInstanceId: string;
  readonly model: string;
}

function familyRank(grid: ModelLevelGrid, providerInstanceId: string): number {
  const family = grid.providers.find((provider) => provider.providerInstanceId === providerInstanceId)?.family;
  const rank = family ? DEFAULT_PROVIDER_FAMILY_ORDER.indexOf(family) : -1;
  return rank === -1 ? DEFAULT_PROVIDER_FAMILY_ORDER.length : rank;
}

/** Columns: the host's chain first, then every other provider; the default scope uses the family order. */
function columnOrder(grid: ModelLevelGrid): { providers: string[]; chainLength: number } {
  const all = [
    ...new Set([
      ...grid.providers.map((provider) => provider.providerInstanceId),
      ...grid.entries.map((e) => e.providerInstanceId),
    ]),
  ];
  const chain = grid.hostId ? grid.providerOrder.filter((provider) => all.includes(provider)) : [];
  const rest = all
    .filter((provider) => !chain.includes(provider))
    .map((provider, index) => ({ provider, index }))
    .sort(
      (left, right) => familyRank(grid, left.provider) - familyRank(grid, right.provider) || left.index - right.index,
    )
    .map(({ provider }) => provider);
  return { providers: [...chain, ...rest], chainLength: chain.length };
}

/** Editor state from the server's grid. Mappings to levels that no longer exist are left out. */
export function draftFromGrid(grid: ModelLevelGrid): ModelLevelDraft {
  const levelKeys = new Set(grid.levels.map((level) => level.key));
  const entries = grid.entries
    .filter((entry) => levelKeys.has(entry.levelKey))
    .map((entry) => ({
      key: modelLevelEntryKey(entry),
      providerInstanceId: entry.providerInstanceId,
      model: entry.model,
      options: entry.options,
      levelKey: entry.levelKey,
      status: entry.status,
      inherited: entry.inherited,
    }));
  return { hostId: grid.hostId, entries, ...columnOrder(grid), orderChanged: false };
}

export function cellEntries(draft: ModelLevelDraft, levelKey: string, providerInstanceId: string): DraftEntry[] {
  return draft.entries.filter(
    (entry) => entry.levelKey === levelKey && entry.providerInstanceId === providerInstanceId,
  );
}

/** Catalog models with no mapping in the draft; a person can place them on a level. */
export function unassignedModels(draft: ModelLevelDraft, catalog: readonly RuntimeModel[]): RuntimeModel[] {
  const mapped = new Set(draft.entries.map((entry) => entry.key));
  const seen = new Set<string>();
  return catalog.filter((model) => {
    const key = modelLevelEntryKey(model);
    if (mapped.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Any edit inside a cell makes the whole cell the host's own, so inherited defaults and the host's own
 * entries never mix ranks within one provider and level.
 */
function ownCell(entries: readonly DraftEntry[], levelKey: string, providerInstanceId: string): DraftEntry[] {
  return entries.map((entry) =>
    entry.levelKey === levelKey && entry.providerInstanceId === providerInstanceId && entry.inherited
      ? { ...entry, inherited: false }
      : entry,
  );
}

/**
 * Puts a model at `index` within its provider's cell on `levelKey`. A model a person moves to another
 * level, or places from the unassigned list, counts as confirmed; reordering within a level keeps its
 * status, so a suggestion stays a suggestion until it is confirmed.
 */
export function placeModel(
  draft: ModelLevelDraft,
  ref: ModelRef,
  target: { readonly levelKey: string; readonly index: number },
): ModelLevelDraft {
  const key = modelLevelEntryKey(ref);
  const existing = draft.entries.find((entry) => entry.key === key);
  const moved: DraftEntry = {
    key,
    providerInstanceId: ref.providerInstanceId,
    model: ref.model,
    options: existing?.options ?? null,
    levelKey: target.levelKey,
    status: existing?.levelKey === target.levelKey ? existing.status : "confirmed",
    inherited: false,
  };
  const rest = ownCell(
    draft.entries.filter((entry) => entry.key !== key),
    target.levelKey,
    ref.providerInstanceId,
  );
  const cell = rest.filter(
    (entry) => entry.levelKey === target.levelKey && entry.providerInstanceId === ref.providerInstanceId,
  );
  const before = cell[Math.max(0, target.index)];
  const position = before ? rest.indexOf(before) : rest.length;
  return { ...draft, entries: [...rest.slice(0, position), moved, ...rest.slice(position)] };
}

/** Confirms, rejects, or restores (back to suggested) one model on its current level. */
export function setModelStatus(draft: ModelLevelDraft, ref: ModelRef, status: ModelLevelStatus): ModelLevelDraft {
  const key = modelLevelEntryKey(ref);
  const target = draft.entries.find((entry) => entry.key === key);
  if (!target) return draft;
  const entries = ownCell(draft.entries, target.levelKey, target.providerInstanceId).map((entry) =>
    entry.key === key ? { ...entry, status } : entry,
  );
  return { ...draft, entries };
}

/** Moves a provider one place earlier or later in the host's failover chain. */
export function moveProvider(draft: ModelLevelDraft, providerInstanceId: string, direction: -1 | 1): ModelLevelDraft {
  const chain = draft.providers.slice(0, draft.chainLength);
  const index = chain.indexOf(providerInstanceId);
  const target = index + direction;
  if (index === -1 || target < 0 || target >= chain.length) return draft;
  const next = [...chain];
  [next[index], next[target]] = [next[target] ?? providerInstanceId, providerInstanceId];
  return { ...draft, providers: [...next, ...draft.providers.slice(draft.chainLength)], orderChanged: true };
}

/** Adds a provider to the end of the chain, or takes it out of the chain. */
export function toggleProviderInChain(draft: ModelLevelDraft, providerInstanceId: string): ModelLevelDraft {
  const chain = draft.providers.slice(0, draft.chainLength);
  const rest = draft.providers.slice(draft.chainLength);
  const inChain = chain.includes(providerInstanceId);
  const nextChain = inChain ? chain.filter((id) => id !== providerInstanceId) : [...chain, providerInstanceId];
  const nextRest = inChain ? [providerInstanceId, ...rest] : rest.filter((id) => id !== providerInstanceId);
  return { ...draft, providers: [...nextChain, ...nextRest], chainLength: nextChain.length, orderChanged: true };
}

/**
 * The `PUT /api/orgs/:id/model-levels` body: the scope's own entries, level by level and column by
 * column, so each model's position in its cell becomes its rank. Untouched inherited defaults stay with
 * the default scope. The chain is sent only when it was changed, so an unsaved default chain keeps
 * picking up new providers.
 */
export function toSaveInput(draft: ModelLevelDraft, levelKeys: readonly string[]): SaveModelLevelGridInput {
  const entries = levelKeys.flatMap((levelKey) =>
    draft.providers.flatMap((provider) =>
      cellEntries(draft, levelKey, provider)
        .filter((entry) => !entry.inherited)
        .map((entry) => ({
          providerInstanceId: entry.providerInstanceId,
          model: entry.model,
          ...(entry.options ? { options: entry.options } : {}),
          levelKey: entry.levelKey,
          status: entry.status,
        })),
    ),
  );
  return {
    hostId: draft.hostId,
    entries,
    ...(draft.hostId && draft.orderChanged ? { providerOrder: draft.providers.slice(0, draft.chainLength) } : {}),
  };
}
