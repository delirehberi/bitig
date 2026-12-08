import type { RuntimeModel } from "../agent-runtime";
import { latestProviderEntries } from "./candidates";
import type { ModelLevelCandidate } from "./model";

/** A host model with no confirmed level mapping: Bitig never launches one without a person's approval (#BIT-421). */
export interface UnconfiguredModelCandidate {
  readonly providerInstanceId: string;
  readonly model: string;
  readonly label: string;
}

export interface ListUnconfiguredCandidatesInput {
  readonly catalog: readonly RuntimeModel[];
  readonly modelLevels: readonly ModelLevelCandidate[];
  /** The host's active provider health rows; a provider out of rotation offers no candidate. */
  readonly unavailable: readonly { readonly providerInstanceId: string; readonly until: string }[];
  /** The host's failover chain, first to last; candidates follow it. */
  readonly providerOrder: readonly string[];
}

function isConfigured(modelLevels: readonly ModelLevelCandidate[], providerInstanceId: string, model: string): boolean {
  return modelLevels.some(
    (entry) => entry.status === "confirmed" && entry.providerInstanceId === providerInstanceId && entry.model === model,
  );
}

/**
 * The host's catalog models that no confirmed level mapping names, on providers that are available now,
 * in the host's provider order. Cost and suitability are not in the catalog, so they are not reported.
 */
export function listUnconfiguredCandidates(input: ListUnconfiguredCandidatesInput): UnconfiguredModelCandidate[] {
  const unavailable = latestProviderEntries(input.unavailable);
  const providerRank = (providerInstanceId: string): number => {
    const index = input.providerOrder.indexOf(providerInstanceId);
    return index >= 0 ? index : input.providerOrder.length;
  };
  return input.catalog
    .filter(
      (model) =>
        !unavailable.has(model.providerInstanceId) &&
        !isConfigured(input.modelLevels, model.providerInstanceId, model.model),
    )
    .sort(
      (left, right) =>
        providerRank(left.providerInstanceId) - providerRank(right.providerInstanceId) ||
        left.model.localeCompare(right.model),
    )
    .map((model) => ({
      providerInstanceId: model.providerInstanceId,
      model: model.model,
      label: model.label ?? model.displayName ?? model.model,
    }));
}
