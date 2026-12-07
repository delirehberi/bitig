import {
  inferProviderFamily,
  type AgentRun,
  type AgentRunFailoverReason,
  type AgentRunProviderVisit,
} from "@bitig/core";
import { formatFullTimestamp } from "../../domain/time-ago";

type RunFailoverBadgeKind = "failover_active" | "retrying" | "paused_limit";

export interface RunFailoverSummary {
  readonly kind: RunFailoverBadgeKind;
  readonly badgeLabel: string;
  readonly tooltip?: string | undefined;
  readonly bannerTone: "info" | "warning";
  readonly bannerTitle: string;
  readonly bannerMessage: string;
}

const FAMILY_DISPLAY_NAMES: Record<string, string | undefined> = {
  claude: "Claude",
  gemini: "Gemini",
  openai: "OpenAI",
};

function nonEmptyTrimmed(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Formats a provider instance + model into a concise display name for failover badges and history,
 * e.g. `"GPT Codex"`, `"Claude"`, `"Gemini"`, `"OpenAI"` (#BIT-301).
 */
export function formatFailoverProviderName(
  providerInstanceId?: string,
  model?: string,
): string {
  const combined = `${providerInstanceId ?? ""} ${model ?? ""}`.toLowerCase();
  if (combined.includes("codex")) return "GPT Codex";
  const family = inferProviderFamily(providerInstanceId, model);
  const familyName = family ? FAMILY_DISPLAY_NAMES[family] : undefined;
  if (familyName) return familyName;
  const trimmedProvider = nonEmptyTrimmed(providerInstanceId);
  if (trimmedProvider) {
    return trimmedProvider.charAt(0).toUpperCase() + trimmedProvider.slice(1);
  }
  return nonEmptyTrimmed(model) ?? "Provider";
}

function sameLocalCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Formats an ISO timestamp in the viewer's local time zone as `"HH:MM"` on the same local day
 * (e.g. `"15:00"`) or `"<Month> <Day>, HH:MM"` when it falls on another calendar day (#BIT-301).
 */
export function formatLocalResetTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const time = `${hh}:${mm}`;
  if (sameLocalCalendarDay(date, now)) {
    return time;
  }
  const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${day}, ${time}`;
}

function findLastFailoverDeparture(
  history: readonly AgentRunProviderVisit[],
): AgentRunProviderVisit | undefined {
  for (let index = history.length - 2; index >= 0; index -= 1) {
    const visit = history[index];
    if (visit?.leftReason !== undefined) return visit;
  }
  return undefined;
}

function continuedMessage(
  reason: Exclude<AgentRunFailoverReason, "stale_session">,
  previousModel: string,
  previousProvider: string,
  model: string,
): string {
  switch (reason) {
    case "usage_limit":
      return `Continued on ${model} after ${previousProvider} hit its usage limit.`;
    case "transient":
      return `Continued on ${model} after ${previousProvider} stopped with a temporary provider error.`;
    case "entity_not_found":
      return `${previousModel} was not found on ${previousProvider}. Continued on ${model}.`;
  }
}

type FailoverRunInput = Pick<
  AgentRun,
  "state" | "providerInstanceId" | "model" | "resumeAt" | "providerHistory"
>;

function describeLeasingFailover(last: AgentRunProviderVisit, resumeAt: string | undefined): RunFailoverSummary {
  const targetName = formatFailoverProviderName(last.providerInstanceId, last.model);
  return {
    kind: "retrying",
    badgeLabel: `Switching to ${targetName}…`,
    ...(resumeAt ? { tooltip: `Switching to ${targetName} (${formatFullTimestamp(resumeAt)})` } : {}),
    bannerTone: "info",
    bannerTitle: `Switching to ${targetName}…`,
    bannerMessage: `Bitig is continuing this run on ${last.model}.`,
  };
}

function describeTransientRetry(
  last: AgentRunProviderVisit,
  resumeAt: string | undefined,
  now: Date,
): RunFailoverSummary {
  const provider = formatFailoverProviderName(last.providerInstanceId, last.model);
  const retryAt = resumeAt ? formatLocalResetTime(resumeAt, now) : undefined;
  return {
    kind: "retrying",
    badgeLabel: "Retrying after network error",
    ...(resumeAt ? { tooltip: `Retrying at ${formatFullTimestamp(resumeAt)}` } : {}),
    bannerTone: "warning",
    bannerTitle: "Retrying after network error",
    bannerMessage: retryAt
      ? `${provider} stopped with a temporary error. Bitig will retry once at ${retryAt}, or you can retry now.`
      : `${provider} stopped with a temporary error. Bitig will retry once on the same provider.`,
  };
}

function describePausedLimit(
  history: readonly AgentRunProviderVisit[],
  last: AgentRunProviderVisit | undefined,
  resumeAt: string | undefined,
  now: Date,
): RunFailoverSummary {
  const isErrorOnly =
    last?.leftReason !== undefined && !history.some((visit) => visit.leftReason === "usage_limit");
  const reasonPhrase = isErrorOnly ? "all providers unavailable" : "all providers at limit";
  const resumeTime = resumeAt ? formatLocalResetTime(resumeAt, now) : undefined;
  const label = resumeTime ? `Paused until ${resumeTime}, ${reasonPhrase}` : `Paused, ${reasonPhrase}`;
  return {
    kind: "paused_limit",
    badgeLabel: label,
    ...(resumeAt ? { tooltip: `Paused until ${formatFullTimestamp(resumeAt)}` } : {}),
    bannerTone: "warning",
    bannerTitle: label,
    bannerMessage:
      "Bitig will resume automatically once an eligible provider is available, or you can try Resume now or Continue on another confirmed model.",
  };
}

function describeLimitedRun(
  run: FailoverRunInput,
  history: readonly AgentRunProviderVisit[],
  now: Date,
): RunFailoverSummary {
  const last = history.at(-1);
  if (last?.leasing) return describeLeasingFailover(last, run.resumeAt);
  if (last && !last.leftAt && last.retriedAt !== undefined) {
    return describeTransientRetry(last, run.resumeAt, now);
  }
  return describePausedLimit(history, last, run.resumeAt, now);
}

const ACTIVE_FAILOVER_STATES = new Set<AgentRun["state"]>(["working", "queued", "waiting_subagent"]);

function describeActiveFailover(
  history: readonly AgentRunProviderVisit[],
  last: AgentRunProviderVisit,
): RunFailoverSummary | undefined {
  const previous = findLastFailoverDeparture(history);
  if (!previous?.leftReason) return undefined;
  const currentProvider = formatFailoverProviderName(last.providerInstanceId, last.model);
  const previousProvider = formatFailoverProviderName(previous.providerInstanceId, previous.model);
  if (previous.leftReason === "stale_session") {
    const title = `Fresh ${currentProvider} session`;
    return {
      kind: "failover_active",
      badgeLabel: title,
      tooltip: `${title} · ${last.model}`,
      bannerTone: "info",
      bannerTitle: title,
      bannerMessage: `The resumed ${previousProvider} session was not found, so ${last.model} continued from the checkpoint in a new one.`,
    };
  }
  const reasonPhrase = previous.leftReason === "usage_limit" ? "at limit" : "unavailable";
  const label = `On ${currentProvider} (${previousProvider} ${reasonPhrase})`;
  return {
    kind: "failover_active",
    badgeLabel: label,
    tooltip: `${label} · ${last.model}`,
    bannerTone: "info",
    bannerTitle: label,
    bannerMessage: continuedMessage(previous.leftReason, previous.model, previousProvider, last.model),
  };
}

/**
 * Derives the failover/paused badge and banner copy for a run (#BIT-301):
 * - `"On GPT Codex (Claude at limit)"` when an active run has failed over to another provider.
 * - `"Retrying after network error"` when waiting for the same-provider transient retry.
 * - `"Paused until 15:00, all providers at limit"` when paused awaiting the nearest provider reset.
 */
export function describeRunFailover(
  run: FailoverRunInput | null | undefined,
  now: Date = new Date(),
): RunFailoverSummary | undefined {
  if (!run) return undefined;
  const history = run.providerHistory ?? [];
  if (run.state === "limited") {
    return describeLimitedRun(run, history, now);
  }
  const last = history.at(-1);
  if (ACTIVE_FAILOVER_STATES.has(run.state) && history.length >= 2 && last && !last.leftAt) {
    return describeActiveFailover(history, last);
  }
  return undefined;
}
