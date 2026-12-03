import type { RuntimeModel } from "./agent-runtime";
import type { ProviderFamily } from "./run-failure";
import { sortRunLevels, type RunLevel } from "./run-profile";
import type { T3ModelSelection, T3ModelSelectionOption } from "./t3";

/** Why a provider is out of rotation: its usage limit, or a temporary error cooldown (plan section 3). */
export const PROVIDER_HEALTH_STATUSES = ["limited", "degraded"] as const;
export type ProviderHealthStatus = (typeof PROVIDER_HEALTH_STATUSES)[number];

/** Where a provider's `until` came from: the runtime, parsed from the stop text, or the default window. */
export const PROVIDER_HEALTH_UNTIL_SOURCES = ["runtime", "parsed", "default"] as const;
export type ProviderHealthUntilSource = (typeof PROVIDER_HEALTH_UNTIL_SOURCES)[number];

/**
 * A model maps to one level as a suggestion until a person confirms it; only confirmed rows drive failover.
 * A rejected row keeps a person's "no" (BIT-296): it hides an org-wide default on that host and stops the
 * model from being suggested again.
 */
export const MODEL_LEVEL_STATUSES = ["suggested", "confirmed", "rejected"] as const;
export type ModelLevelStatus = (typeof MODEL_LEVEL_STATUSES)[number];

/** Who assigned a model to a level: a built-in family rule, the AI router (BIT-188), or a person. */
export const MODEL_LEVEL_SOURCES = ["rule", "router", "manual"] as const;
export type ModelLevelSource = (typeof MODEL_LEVEL_SOURCES)[number];

/** The failover chain when a host has no saved order: Claude, then OpenAI, then Gemini. */
export const DEFAULT_PROVIDER_FAMILY_ORDER: readonly ProviderFamily[] = ["claude", "openai", "gemini"];

/** One provider a run has been on, appended when the run moves to another provider (plan section 5). */
export interface ProviderHistoryEntry {
  providerInstanceId: string;
  model: string;
  /** ISO 8601 timestamp of the moment the run started on this provider. */
  startedAt: string;
}

export interface HostProviderInstance {
  providerInstanceId: string;
  family: ProviderFamily;
}

/**
 * Orders a host's provider instances by the default family chain. Instances of the same family keep
 * the order they were listed in. Families outside the default chain are left out of the failover.
 */
export function buildDefaultProviderOrder(providers: readonly HostProviderInstance[]): string[] {
  const rankOf = (family: ProviderFamily): number => DEFAULT_PROVIDER_FAMILY_ORDER.indexOf(family);
  return providers
    .filter((provider) => rankOf(provider.family) !== -1)
    .map((provider, index) => ({ provider, index }))
    .sort((left, right) => rankOf(left.provider.family) - rankOf(right.provider.family) || left.index - right.index)
    .map(({ provider }) => provider.providerInstanceId);
}

const PROVIDER_FAMILY_PATTERNS: readonly { family: ProviderFamily; pattern: RegExp }[] = [
  { family: "claude", pattern: /claude|anthropic/i },
  { family: "openai", pattern: /codex|openai|gpt/i },
  { family: "gemini", pattern: /gemini|antigravity|google/i },
];

/**
 * Guesses a provider instance's family from its ID or driver kind (e.g. `claudeAgent`, `codex`,
 * `antigravity`). Returns `undefined` for a provider Bitig does not know, which keeps it out of the
 * default failover chain.
 */
export function inferProviderFamily(...names: readonly (string | undefined)[]): ProviderFamily | undefined {
  for (const name of names) {
    if (!name) continue;
    const match = PROVIDER_FAMILY_PATTERNS.find((entry) => entry.pattern.test(name));
    if (match) return match.family;
  }
  return undefined;
}

/**
 * Model option IDs that carry the same effort setting under each provider's own name: `effort` on
 * Claude, `reasoningEffort` on Codex, `thinking_level` on Antigravity (`thinkingEffort` is an older
 * spelling Bitig already accepts). Failover keeps one effort value across all of them.
 */
export const EFFORT_OPTION_ALIASES: readonly string[] = ["effort", "reasoningEffort", "thinking_level", "thinkingEffort"];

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
  const supported = model?.options?.find(
    (option) => isEffortOptionId(option.id) && option.values.includes(effort),
  );
  if (!supported) return target;
  const kept = (target.options ?? []).filter((option) => !isEffortOptionId(option.id));
  return { ...target, options: [...kept, { id: supported.id, value: effort }] };
}

/** One model-to-level mapping as the picker needs it (a `model_levels` row for the host). */
export interface ModelLevelCandidate {
  providerInstanceId: string;
  model: string;
  options: T3ModelSelectionOption[] | null;
  levelKey: string;
  rank: number;
  status: ModelLevelStatus;
}

/** A provider that is out of rotation on the host until `until` (an active `provider_health` row). */
export interface ProviderUnavailability {
  providerInstanceId: string;
  /** ISO 8601 end of the limit or cooldown window. */
  until: string;
}

export interface PickAvailableModelInput {
  /** The organisation's run levels; their `order` decides what "one level up" means. */
  levels: readonly RunLevel[];
  levelKey: string;
  /** The host's failover chain, first to last. Providers outside it are never picked by the walk. */
  providerOrder: readonly string[];
  modelLevels: readonly ModelLevelCandidate[];
  unavailable: readonly ProviderUnavailability[];
  /**
   * The selection the launch resolved to. Kept as is while its provider is available, so a level's
   * own model or a person's pick only changes when its provider is at its limit.
   */
  preferred?: T3ModelSelection | undefined;
  /** Effort to carry over to a substitute model. */
  effort?: string | undefined;
  /** The host's model catalog; without it a substitute keeps its own mapped options. */
  catalog?: readonly RuntimeModel[] | undefined;
  /** Provider instances to skip even when available, e.g. the one a run just failed on. */
  exclude?: readonly string[] | undefined;
}

export type PickAvailableModelResult =
  | {
      available: true;
      selection: T3ModelSelection;
      levelKey: string;
      /** True when the picked model differs from `preferred`. */
      substituted: boolean;
    }
  | {
      available: false;
      levelKey: string;
      /** ISO 8601 time the first skipped provider with a usable model becomes available again. */
      until?: string | undefined;
    };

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
  const untilByProvider = new Map<string, string>();
  for (const entry of input.unavailable) {
    const known = untilByProvider.get(entry.providerInstanceId);
    if (!known || Date.parse(entry.until) > Date.parse(known)) {
      untilByProvider.set(entry.providerInstanceId, entry.until);
    }
  }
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
    const normalizedLevelKey = level.key.trim().toLowerCase();
    const confirmed = input.modelLevels
      .filter((entry) => entry.status === "confirmed" && entry.levelKey.trim().toLowerCase() === normalizedLevelKey)
      .sort((left, right) => left.rank - right.rank || left.model.localeCompare(right.model));
    for (const providerInstanceId of input.providerOrder) {
      if (excluded.has(providerInstanceId)) continue;
      const candidate = confirmed.find((entry) => entry.providerInstanceId === providerInstanceId);
      if (!candidate) continue;
      const until = untilByProvider.get(providerInstanceId);
      if (until) {
        if (!earliest || Date.parse(until) < Date.parse(earliest)) earliest = until;
        continue;
      }
      const target: T3ModelSelection = {
        providerInstanceId,
        model: candidate.model,
        ...(candidate.options && candidate.options.length > 0
          ? { options: candidate.options.map((option) => ({ ...option })) }
          : {}),
      };
      return {
        available: true,
        selection: carryEffortOption(target, input.effort, input.catalog),
        levelKey: level.key,
        substituted: true,
      };
    }
  }
  if (preferred && !excluded.has(preferred.providerInstanceId)) {
    const until = untilByProvider.get(preferred.providerInstanceId);
    if (until && (!earliest || Date.parse(until) < Date.parse(earliest))) earliest = until;
  }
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

/** One active provider limit or cooldown entry on a host (plan section 3, #BIT-301). */
export interface ProviderHealthEntry {
  readonly hostId: string;
  readonly providerInstanceId: string;
  readonly pool: string;
  readonly status: ProviderHealthStatus;
  readonly since: string;
  readonly until: string;
  readonly untilSource: ProviderHealthUntilSource;
  readonly reason: string | null;
}

/** A confirmed model at or above a run's level, offered in the "Continue on …" action (#BIT-301). */
export interface T3ContinueModelOption {
  readonly providerInstanceId: string;
  readonly model: string;
  readonly options?: T3ModelSelectionOption[] | undefined;
  readonly levelKey: string;
  readonly levelLabel: string;
  readonly available: boolean;
  readonly unavailableStatus?: ProviderHealthStatus | undefined;
  readonly unavailableUntil?: string | undefined;
}

export interface ListContinueModelOptionsInput {
  readonly levels: readonly RunLevel[];
  readonly levelKey: string | undefined;
  readonly providerOrder: readonly string[];
  readonly modelLevels: readonly ModelLevelCandidate[];
  readonly health: readonly Pick<ProviderHealthEntry, "providerInstanceId" | "status" | "until">[];
}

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

  const healthByProvider = new Map<string, Pick<ProviderHealthEntry, "status" | "until">>();
  for (const entry of input.health) {
    const existing = healthByProvider.get(entry.providerInstanceId);
    if (!existing || Date.parse(entry.until) > Date.parse(existing.until)) {
      healthByProvider.set(entry.providerInstanceId, { status: entry.status, until: entry.until });
    }
  }

  const providerRank = (providerInstanceId: string): number => {
    const idx = input.providerOrder.indexOf(providerInstanceId);
    return idx >= 0 ? idx : input.providerOrder.length;
  };

  const results: T3ContinueModelOption[] = [];
  for (const level of eligibleLevels) {
    const normalizedLevelKey = level.key.trim().toLowerCase();
    const candidates = input.modelLevels
      .filter(
        (entry) =>
          entry.status === "confirmed" &&
          entry.levelKey.trim().toLowerCase() === normalizedLevelKey,
      )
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
        providerInstanceId: candidate.providerInstanceId,
        model: candidate.model,
        ...(candidate.options && candidate.options.length > 0
          ? { options: candidate.options.map((option) => ({ ...option })) }
          : {}),
        levelKey: level.key,
        levelLabel: level.label,
        available: blocked === undefined,
        ...(blocked ? { unavailableStatus: blocked.status, unavailableUntil: blocked.until } : {}),
      });
    }
  }
  return results;
}

