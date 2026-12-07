import type { PickAvailableModelInput, PickAvailableModelResult, ModelLevelCandidate } from "./model";
import { sortRunLevels } from "../run-profile";
import type { T3ModelSelection } from "../t3";
import { carryEffortOption } from "./effort";
import { candidateSelection, confirmedLevelCandidates, latestProviderEntries } from "./candidates";

function earlierUntil(current: string | undefined, candidate: string | undefined): string | undefined {
  if (!candidate) return current;
  return !current || Date.parse(candidate) < Date.parse(current) ? candidate : current;
}

function preferredUntil(input: PickAvailableModelInput): string | undefined {
  if (!input.preferred || input.exclude?.includes(input.preferred.providerInstanceId)) return undefined;
  return latestProviderEntries(input.unavailable).get(input.preferred.providerInstanceId)?.until;
}

function pickLevel(
  input: PickAvailableModelInput,
  levelKey: string,
): { selection?: T3ModelSelection; until?: string | undefined } {
  const excluded = new Set(input.exclude ?? []);
  const unavailable = latestProviderEntries(input.unavailable);
  const confirmed = confirmedLevelCandidates(input.modelLevels, levelKey).sort(
    (left, right) => left.rank - right.rank || left.model.localeCompare(right.model),
  );
  let earliest: string | undefined;
  for (const providerInstanceId of input.providerOrder) {
    if (excluded.has(providerInstanceId)) continue;
    const candidate = confirmed.find((entry) => entry.providerInstanceId === providerInstanceId);
    if (!candidate) continue;
    const blocked = unavailable.get(providerInstanceId);
    if (blocked?.until) {
      earliest = earlierUntil(earliest, blocked.until);
      continue;
    }
    return { selection: carryEffortOption(candidateSelection(candidate), input.effort, input.catalog) };
  }
  return { until: earliest };
}

/**
 * Picks the model a launch should use on one host (#BIT-295, plan sections 3 and 4):
 * 1. `preferred`, when its provider is available and not excluded.
 * 2. Otherwise the first **confirmed** model at `levelKey`, walking `providerOrder` and skipping
 *    unavailable or excluded providers; within a provider the lowest `rank` wins.
 * 3. Otherwise the same walk one level up (never down, never more than one level).
 * 4. Otherwise "none available", with the earliest `until` among skipped providers that had a usable
 *    model, so the caller knows when to try again.
 */
export function pickAvailableModel(input: PickAvailableModelInput): PickAvailableModelResult {
  const levelKey = input.levelKey.trim().toLowerCase();
  const excluded = new Set(input.exclude ?? []);
  const untilByProvider = latestProviderEntries(input.unavailable);
  const usable = (providerInstanceId: string): boolean =>
    !excluded.has(providerInstanceId) && !untilByProvider.has(providerInstanceId);

  const preferred = input.preferred;
  if (preferred && usable(preferred.providerInstanceId)) {
    return { available: true, selection: preferred, levelKey, substituted: false };
  }

  const sorted = sortRunLevels(input.levels);
  const index = sorted.findIndex((level) => level.key === levelKey);
  const tried = index < 0 ? [] : sorted.slice(index, index + 2);
  let earliest: string | undefined;
  for (const level of tried) {
    const result = pickLevel(input, level.key);
    if (result.selection) {
      return {
        available: true,
        selection: result.selection,
        levelKey: level.key,
        substituted: true,
      };
    }
    earliest = earlierUntil(earliest, result.until);
  }
  earliest = earlierUntil(earliest, preferredUntil(input));
  return { available: false, levelKey, ...(earliest ? { until: earliest } : {}) };
}

/**
 * The level a launch runs at when a model was named directly (a person's pick or a profile
 * override): the model's confirmed mapping, else the project's default level.
 */
export function levelForSelection(
  selection: Pick<T3ModelSelection, "providerInstanceId" | "model">,
  modelLevels: readonly ModelLevelCandidate[],
  projectDefaultLevel: string | null | undefined,
): string | undefined {
  const mapped = modelLevels.find(
    (entry) =>
      entry.status === "confirmed" &&
      entry.providerInstanceId === selection.providerInstanceId &&
      entry.model === selection.model,
  );
  if (mapped) return mapped.levelKey.trim().toLowerCase();
  const fallback = projectDefaultLevel?.trim().toLowerCase();
  return fallback && fallback.length > 0 ? fallback : undefined;
}
