import type { ProviderFamily } from "./run-failure";

/** Why a provider is out of rotation: its usage limit, or a temporary error cooldown (plan section 3). */
export const PROVIDER_HEALTH_STATUSES = ["limited", "degraded"] as const;
export type ProviderHealthStatus = (typeof PROVIDER_HEALTH_STATUSES)[number];

/** Where a provider's `until` came from: the runtime, parsed from the stop text, or the default window. */
export const PROVIDER_HEALTH_UNTIL_SOURCES = ["runtime", "parsed", "default"] as const;
export type ProviderHealthUntilSource = (typeof PROVIDER_HEALTH_UNTIL_SOURCES)[number];

/** A model maps to one level as a suggestion until a person confirms it; only confirmed rows drive failover. */
export const MODEL_LEVEL_STATUSES = ["suggested", "confirmed"] as const;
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
