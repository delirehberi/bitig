import type { T3ModelSelectionOption, T3ModelSelection } from "../t3";
import type { RuntimeModel } from "../agent-runtime";

/**
 * Model option IDs that carry the same effort setting under each provider's own name: `effort` on
 * Claude, `reasoningEffort` on Codex, `thinking_level` on Antigravity (`thinkingEffort` is an older
 * spelling Bitig already accepts). Failover keeps one effort value across all of them.
 */
export const EFFORT_OPTION_ALIASES: readonly string[] = [
  "effort",
  "reasoningEffort",
  "thinking_level",
  "thinkingEffort",
];

function isEffortOptionId(id: string): boolean {
  return EFFORT_OPTION_ALIASES.includes(id);
}

/** The effort value in a selection's options, whatever the provider calls it. */
export function readEffortOption(options: readonly T3ModelSelectionOption[] | null | undefined): string | undefined {
  const option = options?.find((candidate) => isEffortOptionId(candidate.id));
  return typeof option?.value === "string" ? option.value : undefined;
}

/**
 * Puts `effort` on a target model's options under the target's own option name, but only when the
 * host's catalog says the target model offers that value. Otherwise the target keeps its own mapped
 * options unchanged.
 */
export function carryEffortOption(
  target: T3ModelSelection,
  effort: string | undefined,
  catalog: readonly RuntimeModel[] | undefined,
): T3ModelSelection {
  if (!effort || !catalog) return target;
  const model = catalog.find(
    (entry) => entry.providerInstanceId === target.providerInstanceId && entry.model === target.model,
  );
  const supported = model?.options?.find((option) => isEffortOptionId(option.id) && option.values.includes(effort));
  if (!supported) return target;
  const kept = (target.options ?? []).filter((option) => !isEffortOptionId(option.id));
  return { ...target, options: [...kept, { id: supported.id, value: effort }] };
}
