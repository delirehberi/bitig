import type { ListContinueModelOptionsInput, T3ContinueModelOption } from "./model";
import { sortRunLevels } from "../run-profile";
import { candidateSelection, confirmedLevelCandidates, latestProviderEntries } from "./candidates";

/**
 * Lists every confirmed model on the host at `levelKey` or any higher level (never lower),
 * ordered by level order, host provider order, and rank (#BIT-301).
 */
export function listContinueModelOptions(input: ListContinueModelOptionsInput): T3ContinueModelOption[] {
  const sortedLevels = sortRunLevels(input.levels);
  const normalizedTarget = input.levelKey?.trim().toLowerCase();
  const startIndex = normalizedTarget
    ? sortedLevels.findIndex((level) => level.key.trim().toLowerCase() === normalizedTarget)
    : -1;
  const eligibleLevels = startIndex >= 0 ? sortedLevels.slice(startIndex) : sortedLevels;

  const healthByProvider = latestProviderEntries(input.health);

  const providerRank = (providerInstanceId: string): number => {
    const idx = input.providerOrder.indexOf(providerInstanceId);
    return idx >= 0 ? idx : input.providerOrder.length;
  };

  const results: T3ContinueModelOption[] = [];
  for (const level of eligibleLevels) {
    const candidates = confirmedLevelCandidates(input.modelLevels, level.key)
      .sort(
        (left, right) =>
          providerRank(left.providerInstanceId) - providerRank(right.providerInstanceId) ||
          left.providerInstanceId.localeCompare(right.providerInstanceId) ||
          left.rank - right.rank ||
          left.model.localeCompare(right.model),
      );
    for (const candidate of candidates) {
      const blocked = healthByProvider.get(candidate.providerInstanceId);
      results.push({
        ...candidateSelection(candidate),
        levelKey: level.key,
        levelLabel: level.label,
        available: blocked === undefined,
        ...(blocked ? { unavailableStatus: blocked.status, unavailableUntil: blocked.until } : {}),
      });
    }
  }
  return results;
}
