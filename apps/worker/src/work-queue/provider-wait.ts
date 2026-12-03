import {
  PROVIDER_FAMILIES,
  classifyRunStop,
  inferProviderFamily,
  type RunStopClassification,
  type T3ModelSelection,
} from "@bitig/core";

export const ALL_PROVIDERS_AT_LIMIT_PREFIX = "All providers at limit";

/**
 * Formats the work-queue waiting reason shown when every provider at a task's level is unavailable
 * on its host (#BIT-300): `"All providers at limit until HH:MM"` (UTC), or `"All providers at limit"`
 * when no reset timestamp is available.
 */
export function formatAllProvidersAtLimit(until: string | undefined): string {
  if (!until) return ALL_PROVIDERS_AT_LIMIT_PREFIX;
  const ms = Date.parse(until);
  if (!Number.isFinite(ms)) return ALL_PROVIDERS_AT_LIMIT_PREFIX;
  return `${ALL_PROVIDERS_AT_LIMIT_PREFIX} until ${new Date(ms).toISOString().slice(11, 16)}`;
}

/**
 * Classifies a launch error message using `@bitig/core`'s `classifyRunStop` instead of ad-hoc
 * dispatcher regexes (#BIT-300). Uses the selection's provider family when known, and falls back
 * across known provider families so shared sign-in errors and provider-specific limit messages are
 * still recognized when no explicit selection is attached to the queue entry.
 */
export function classifyLaunchError(
  message: string,
  selection: Pick<T3ModelSelection, "providerInstanceId" | "model"> | null | undefined,
  now: Date,
): RunStopClassification {
  const family = selection ? inferProviderFamily(selection.providerInstanceId, selection.model) : undefined;
  if (family) {
    const hinted = classifyRunStop(message, family, now);
    if (hinted.class !== "unknown") return hinted;
  }
  for (const candidate of PROVIDER_FAMILIES) {
    if (candidate === family) continue;
    const result = classifyRunStop(message, candidate, now);
    if (result.class !== "unknown") return result;
  }
  return classifyRunStop(message, family ?? PROVIDER_FAMILIES[0], now);
}
