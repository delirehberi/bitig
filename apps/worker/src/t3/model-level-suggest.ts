import {
  modelLevelEntryKey,
  suggestLevelByFamilyRule,
  EFFORT_OPTION_ALIASES,
  type ModelLevelGridEntry,
  type ModelLevelSource,
  type ModelLevelSuggestResult,
  type RunLevel,
  type RuntimeModel,
} from "@bitig/core";
import type { ReplaceModelLevelEntry } from "@bitig/storage-d1";
import { loadModelLevelGrid, type ModelLevelGridDeps } from "./model-level-grid";
import type { ModelLevelRouterModel } from "./model-level-router";
import type { RunProfileRouter, RunProfileSuggestionFailure } from "./router";

export interface ModelLevelSuggestDeps extends ModelLevelGridDeps {
  /** The org's AI router, or why there is none. */
  readonly router:
    | { readonly ok: true; readonly router: RunProfileRouter }
    | { readonly ok: false; readonly failure: RunProfileSuggestionFailure };
  readonly signal?: AbortSignal | undefined;
}

interface NewSuggestion {
  readonly model: RuntimeModel;
  readonly levelKey: string;
  readonly source: ModelLevelSource;
}

/** Catalog models with no mapping in the scope or inherited from the default, including rejected ones. */
function unmappedModels(catalog: readonly RuntimeModel[], entries: readonly ModelLevelGridEntry[]): RuntimeModel[] {
  const known = new Set(entries.map((entry) => modelLevelEntryKey(entry)));
  const unmapped = new Map<string, RuntimeModel>();
  for (const model of catalog) {
    const key = modelLevelEntryKey(model);
    if (!known.has(key) && !unmapped.has(key)) unmapped.set(key, model);
  }
  return [...unmapped.values()];
}

function toRouterModel(model: RuntimeModel): ModelLevelRouterModel {
  const efforts = model.options?.find((option) => EFFORT_OPTION_ALIASES.includes(option.id))?.values ?? [];
  return {
    providerInstanceId: model.providerInstanceId,
    model: model.model,
    driverKind: model.driverKind,
    label: model.label ?? model.displayName,
    efforts: efforts.filter((value): value is string => typeof value === "string"),
  };
}

function describeFailure(failure: RunProfileSuggestionFailure): string {
  return failure.reason === "http_error" ? `http_error (${String(failure.status)})` : failure.reason;
}

async function askRouter(
  deps: ModelLevelSuggestDeps,
  models: readonly RuntimeModel[],
  levels: readonly RunLevel[],
): Promise<{ suggestions: NewSuggestion[]; failure?: string }> {
  if (models.length === 0) return { suggestions: [] };
  if (!deps.router.ok) return { suggestions: [], failure: describeFailure(deps.router.failure) };
  const { router } = deps.router;
  if (!router.suggestModelLevels) return { suggestions: [], failure: "not_configured" };
  const outcome = await router.suggestModelLevels(models.map(toRouterModel), { levels, signal: deps.signal });
  if (!outcome.ok) {
    if (outcome.failure.reason === "http_error") {
      console.warn("AI router model level suggestion failed", outcome.failure);
    }
    return { suggestions: [], failure: describeFailure(outcome.failure) };
  }
  const byKey = new Map(models.map((model) => [modelLevelEntryKey(model), model]));
  return {
    suggestions: outcome.suggestions.flatMap((suggestion) => {
      const model = byKey.get(modelLevelEntryKey(suggestion));
      return model ? [{ model, levelKey: suggestion.levelKey, source: "router" as const }] : [];
    }),
  };
}

/** New suggestions go after the models already at their level, so a person's ranking stays on top. */
function appendSuggestions(
  entries: readonly ModelLevelGridEntry[],
  suggestions: readonly NewSuggestion[],
): ReplaceModelLevelEntry[] {
  const nextRank = new Map<string, number>();
  for (const entry of entries) {
    nextRank.set(entry.levelKey, Math.max(nextRank.get(entry.levelKey) ?? 0, entry.rank + 1));
  }
  const own = entries
    .filter((entry) => !entry.inherited)
    .map((entry): ReplaceModelLevelEntry => ({
      providerInstanceId: entry.providerInstanceId,
      model: entry.model,
      options: entry.options,
      levelKey: entry.levelKey,
      rank: entry.rank,
      status: entry.status,
      source: entry.source,
    }));
  const added = suggestions.map((suggestion): ReplaceModelLevelEntry => {
    const rank = nextRank.get(suggestion.levelKey) ?? 0;
    nextRank.set(suggestion.levelKey, rank + 1);
    return {
      providerInstanceId: suggestion.model.providerInstanceId,
      model: suggestion.model.model,
      options: null,
      levelKey: suggestion.levelKey,
      rank,
      status: "suggested",
      source: suggestion.source,
    };
  });
  return [...own, ...added];
}

/**
 * Suggests a level for every catalog model in a scope that has none yet (BIT-296, plan section 4):
 * first the built-in family rules, then the org's AI router for the models no rule knows. Suggestions
 * stay `suggested` until a person confirms them, so they never drive a launch or a failover. Rejected
 * models are not suggested again. Catalog errors propagate, since there is nothing to suggest from.
 */
export async function suggestModelLevels(
  deps: ModelLevelSuggestDeps,
  hostId: string | null,
): Promise<ModelLevelSuggestResult> {
  const catalog = await deps.loadCatalog(hostId);
  const grid = await loadModelLevelGrid(deps, hostId, { catalog });
  const unmapped = unmappedModels(catalog, grid.entries);

  const byRule: NewSuggestion[] = [];
  const unknown: RuntimeModel[] = [];
  for (const model of unmapped) {
    const levelKey = suggestLevelByFamilyRule(model, grid.levels);
    if (levelKey) byRule.push({ model, levelKey, source: "rule" });
    else unknown.push(model);
  }
  const routed = await askRouter(deps, unknown, grid.levels);
  const placed = new Set(routed.suggestions.map((suggestion) => modelLevelEntryKey(suggestion.model)));
  const suggestions = [...byRule, ...routed.suggestions];

  if (suggestions.length > 0) {
    await deps.failover.replaceModelLevels(hostId, appendSuggestions(grid.entries, suggestions), deps.now());
  }
  return {
    grid: suggestions.length > 0 ? await loadModelLevelGrid(deps, hostId, { catalog }) : grid,
    added: { rule: byRule.length, router: routed.suggestions.length },
    unplaced: unknown
      .filter((model) => !placed.has(modelLevelEntryKey(model)))
      .map((model) => `${model.providerInstanceId}/${model.model}`),
    ...(routed.failure ? { routerFailure: routed.failure } : {}),
  };
}
