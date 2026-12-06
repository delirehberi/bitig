import type { RunLevel, T3ModelCapability } from "@bitig/core";
import { DEFAULT_ROUTER_EFFORT_VALUES } from "./types";

const EFFORT_OPTION_IDS: ReadonlySet<string> = new Set(["effort", "reasoningEffort", "thinkingEffort"]);

/** Whether a model option holds the reasoning effort. */
export function isEffortOption(option: { readonly id: string }): boolean {
  return EFFORT_OPTION_IDS.has(option.id);
}

/** The text effort configured on a level's model selection. */
export function configuredEffort(selection: RunLevel["selection"]): string | undefined {
  return selection?.options
    ?.filter(isEffortOption)
    .map((option) => option.value)
    .find((value) => typeof value === "string");
}

/** The default efforts, plus `effort` when it is not one of them. */
export function withDefaultEfforts(effort: string | undefined): string[] {
  const efforts: string[] = [...DEFAULT_ROUTER_EFFORT_VALUES];
  return effort === undefined || efforts.includes(effort) ? efforts : [...efforts, effort];
}

function capabilityEfforts(
  selection: RunLevel["selection"],
  capabilities: readonly T3ModelCapability[],
): string[] {
  if (!selection) return [];
  const capability = capabilities.find(
    (candidate) =>
      candidate.providerInstanceId === selection.providerInstanceId.trim() &&
      candidate.model === selection.model.trim(),
  );
  const values = capability?.options?.find(isEffortOption)?.values ?? [];
  return [...new Set(values.filter((value) => typeof value === "string"))];
}

/**
 * Derives allowed effort values per level from the organisation's levels and optional T3 model capabilities.
 */
export function buildEffortValuesByLevel(
  levels: Iterable<RunLevel>,
  capabilities: readonly T3ModelCapability[] = [],
): Record<string, readonly string[]> {
  const result: Record<string, readonly string[]> = {};
  for (const level of levels) {
    const efforts = capabilityEfforts(level.selection, capabilities);
    result[level.key] =
      efforts.length > 0 ? efforts : withDefaultEfforts(configuredEffort(level.selection));
  }
  return result;
}
