import type { ModelLevelCandidate } from "./model";
import type { T3ModelSelection } from "../t3";

export function latestProviderEntries<Entry extends { providerInstanceId: string; until: string }>(
  entries: readonly Entry[],
): Map<string, Entry> {
  const latest = new Map<string, Entry>();
  for (const entry of entries) {
    const known = latest.get(entry.providerInstanceId);
    if (!known || Date.parse(entry.until) > Date.parse(known.until)) {
      latest.set(entry.providerInstanceId, entry);
    }
  }
  return latest;
}

export function candidateSelection(candidate: ModelLevelCandidate): T3ModelSelection {
  return {
    providerInstanceId: candidate.providerInstanceId,
    model: candidate.model,
    ...(candidate.options && candidate.options.length > 0
      ? { options: candidate.options.map((option) => ({ ...option })) }
      : {}),
  };
}

export function confirmedLevelCandidates(
  candidates: readonly ModelLevelCandidate[],
  levelKey: string,
): ModelLevelCandidate[] {
  const normalized = levelKey.trim().toLowerCase();
  return candidates.filter(
    (entry) => entry.status === "confirmed" && entry.levelKey.trim().toLowerCase() === normalized,
  );
}
