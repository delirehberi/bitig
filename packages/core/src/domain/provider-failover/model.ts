import type { ProviderFamily } from "../run-failure";
import type { T3ModelSelectionOption, T3ModelSelection } from "../t3";
import type { RunLevel } from "../run-profile";
import type { RuntimeModel } from "../agent-runtime";

/** Why a provider is out of rotation: its usage limit, or a temporary error cooldown (plan section 3). */
export type ProviderHealthStatus = "limited" | "degraded";

/** Where a provider's `until` came from: the runtime, parsed from the stop text, or the default window. */
export type ProviderHealthUntilSource = "runtime" | "parsed" | "default";

/**
 * A model maps to one level as a suggestion until a person confirms it; only confirmed rows drive failover.
 * A rejected row keeps a person's "no" (BIT-296): it hides an org-wide default on that host and stops the
 * model from being suggested again.
 */
export const MODEL_LEVEL_STATUSES = ["suggested", "confirmed", "rejected"] as const;

export type ModelLevelStatus = (typeof MODEL_LEVEL_STATUSES)[number];

/** Who assigned a model to a level: a built-in family rule, the AI router (BIT-188), or a person. */
export type ModelLevelSource = "rule" | "router" | "manual";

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
interface ProviderUnavailability {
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
