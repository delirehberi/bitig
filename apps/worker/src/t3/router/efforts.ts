import type { RunLevel, T3ModelCapability } from "@bitig/core";
import { DEFAULT_ROUTER_EFFORT_VALUES } from "./types";

/**
 * Derives allowed effort values per level from the organisation's levels and optional T3 model capabilities.
 */
export function buildEffortValuesByLevel(
  levels: Iterable<RunLevel>,
  capabilities?: readonly T3ModelCapability[],
): Record<string, readonly string[]> {
  const result: Record<string, readonly string[]> = {};
  for (const level of levels) {
    const sel = level.selection;
    let efforts: string[] | undefined;

    if (sel && capabilities && capabilities.length > 0) {
      const cap = capabilities.find(
        (c) =>
          c.providerInstanceId === sel.providerInstanceId.trim() &&
          c.model === sel.model.trim(),
      );
      const effortOpt = cap?.options?.find(
        (opt) =>
          opt.id === "effort" || opt.id === "reasoningEffort" || opt.id === "thinkingEffort",
      );
      if (effortOpt && effortOpt.values.length > 0) {
        const stringVals = effortOpt.values.filter((v): v is string => typeof v === "string");
        if (stringVals.length > 0) {
          efforts = [...new Set(stringVals)];
        }
      }
    }

    if (!efforts) {
      const configuredEffort = sel?.options?.find(
        (opt) =>
          (opt.id === "effort" || opt.id === "reasoningEffort" || opt.id === "thinkingEffort") &&
          typeof opt.value === "string",
      );
      const base = [...DEFAULT_ROUTER_EFFORT_VALUES];
      if (
        configuredEffort &&
        typeof configuredEffort.value === "string" &&
        !base.includes(configuredEffort.value as (typeof DEFAULT_ROUTER_EFFORT_VALUES)[number])
      ) {
        base.push(configuredEffort.value as (typeof DEFAULT_ROUTER_EFFORT_VALUES)[number]);
      }
      efforts = base;
    }

    result[level.key] = efforts;
  }
  return result;
}
