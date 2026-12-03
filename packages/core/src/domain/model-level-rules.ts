import { sortRunLevels, type RunLevel } from "./run-profile";

/** How strong a model family is relative to the org's other levels. */
export type ModelTier = "low" | "mid" | "high";

/**
 * Where each tier sits in the org's ordered levels, from 0 (lowest) to 1 (highest). Orgs name and
 * count their levels freely, so a tier maps to a position instead of a fixed key: with
 * cheap/standard/strong, low → cheap, mid → standard and high → strong.
 */
const TIER_POSITION: Readonly<Record<ModelTier, number>> = { low: 0.2, mid: 0.5, high: 0.8 };

/** A word in a model ID or label: separated by `-`, `_`, `.`, a space or an edge. */
function word(alternatives: string): RegExp {
  return new RegExp(`(?:^|[-_.\\s])(?:${alternatives})(?:$|[-_.\\s])`, "i");
}

/**
 * Built-in family rules (plan section 4). Checked in order, so a small variant wins over its family:
 * `gpt-5-codex-mini` is low, `gpt-5-codex-max` is high, `gpt-5-codex` is mid. These only suggest a
 * level; a person confirms it in Settings.
 */
export const MODEL_FAMILY_RULES: readonly { readonly tier: ModelTier; readonly pattern: RegExp }[] = [
  { tier: "low", pattern: /haiku/i },
  { tier: "low", pattern: word("mini|nano|flash|lite") },
  { tier: "high", pattern: /opus/i },
  { tier: "high", pattern: word("pro|max") },
  { tier: "mid", pattern: /sonnet|codex/i },
];

export interface FamilyRuleModel {
  readonly model: string;
  readonly label?: string | undefined;
  readonly displayName?: string | undefined;
}

/** The tier the first matching family rule gives a model, from its ID, label or display name. */
export function modelTierByFamilyRule(model: FamilyRuleModel): ModelTier | undefined {
  const names = [model.model, model.label, model.displayName].filter(
    (name): name is string => typeof name === "string" && name.length > 0,
  );
  return MODEL_FAMILY_RULES.find((rule) => names.some((name) => rule.pattern.test(name)))?.tier;
}

/** The level key at a tier's position in the org's ordered levels, or `undefined` with no levels. */
export function levelKeyForTier(tier: ModelTier, levels: readonly RunLevel[]): string | undefined {
  const sorted = sortRunLevels(levels);
  if (sorted.length === 0) return undefined;
  const index = Math.round(TIER_POSITION[tier] * (sorted.length - 1));
  return sorted[index]?.key;
}

/** The level a family rule suggests for a model, or `undefined` when no rule knows its family. */
export function suggestLevelByFamilyRule(model: FamilyRuleModel, levels: readonly RunLevel[]): string | undefined {
  const tier = modelTierByFamilyRule(model);
  return tier ? levelKeyForTier(tier, levels) : undefined;
}
