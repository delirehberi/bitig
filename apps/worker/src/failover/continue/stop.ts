import {
  PROVIDER_LABELS,
  classifyRunStop,
  inferProviderFamily,
  type AgentRun,
  type AgentRunFailoverReason,
  type AgentRunProviderVisit,
  type RunStopClassification,
} from "@bitig/core";

export function label(visit: Pick<AgentRunProviderVisit, "providerInstanceId" | "model">): string {
  return `${visit.model} (${visit.providerInstanceId})`;
}

/** What happened on the provider a run left, as the start of a sentence. */
export function describeLeaving(
  visit: Pick<AgentRunProviderVisit, "providerInstanceId" | "model">,
  reason: AgentRunFailoverReason,
): string {
  const family = inferProviderFamily(visit.providerInstanceId, visit.model);
  const provider = family ? PROVIDER_LABELS[family] : visit.providerInstanceId;
  switch (reason) {
    case "usage_limit":
      return `${label(visit)} hit its usage limit`;
    case "transient":
      return `${label(visit)} failed twice with a temporary provider error`;
    case "entity_not_found":
      return `${visit.model} not found on ${provider} ("Requested entity was not found.")`;
    case "stale_session":
      return `The resumed ${provider} session for ${visit.model} was not found ("Requested entity was not found.")`;
  }
}

/** The stop classes after which Bitig moves the run itself. */
export function isFailoverClass(
  stopClass: RunStopClassification["class"] | undefined,
): stopClass is "usage_limit" | "transient" | "provider_entity_not_found" {
  return stopClass === "usage_limit" || stopClass === "transient" || stopClass === "provider_entity_not_found";
}

export function classifyStop(
  run: Pick<AgentRun, "providerInstanceId" | "model">,
  stopText: string | undefined,
  now: number,
): RunStopClassification | undefined {
  if (!stopText) return undefined;
  const family = inferProviderFamily(run.providerInstanceId, run.model);
  return family ? classifyRunStop(stopText, family, new Date(now)) : undefined;
}

/**
 * Whether failover handles this stop (a usage limit, a temporary provider error or a provider
 * `NOT_FOUND`). "Retry on the next level up" is not offered for these stops (plan section 7).
 */
export function isFailoverStop(
  run: Pick<AgentRun, "providerInstanceId" | "model">,
  stopText: string | undefined,
  now: number,
): boolean {
  return isFailoverClass(classifyStop(run, stopText, now)?.class);
}

/**
 * Whether the run is Bitig's (`limited`) or stopped on a provider it left for a usage limit or a
 * temporary error. Used where the stop text is not at hand, e.g. the run profile.
 */
export function isFailoverRun(
  run: Pick<AgentRun, "state" | "providerInstanceId" | "model" | "providerHistory">,
): boolean {
  if (run.state === "limited") return true;
  const current = run.providerHistory?.findLast(
    (visit) => visit.providerInstanceId === run.providerInstanceId && visit.model === run.model,
  );
  return Boolean(current?.leftAt);
}
