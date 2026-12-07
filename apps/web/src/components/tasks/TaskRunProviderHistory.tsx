import type { AgentRunProviderVisit } from "@bitig/core";
import { ArrowRightLeft } from "lucide-react";
import { formatFullTimestamp } from "../../domain/time-ago";
import { formatFailoverProviderName, formatLocalResetTime } from "./run-failover-labels";

interface TaskRunProviderHistoryProps {
  readonly history: readonly AgentRunProviderVisit[] | undefined;
  readonly now?: Date | undefined;
}

function describeVisitOutcome(visit: AgentRunProviderVisit): { readonly label: string; readonly className: string } {
  if (visit.leasing) {
    return { label: "switching", className: "border-accent/30 bg-accent-soft text-accent-ink" };
  }
  if (visit.leftReason === "usage_limit") {
    return {
      label: "usage limit",
      className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    };
  }
  if (visit.leftReason === "transient") {
    return { label: "network error", className: "border-danger/30 bg-danger-soft text-danger" };
  }
  if (visit.leftReason === "entity_not_found") {
    return { label: "not found", className: "border-danger/30 bg-danger-soft text-danger" };
  }
  if (visit.leftReason === "stale_session") {
    return { label: "session lost", className: "border-rule bg-paper-2 text-ink-2" };
  }
  if (visit.supersededBySessionId) {
    return { label: "relaunched", className: "border-rule bg-paper-2 text-ink-2" };
  }
  if (visit.leftAt) {
    return { label: "switched", className: "border-rule bg-paper-2 text-ink-2" };
  }
  if (visit.retriedAt) {
    return { label: "retried", className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
  }
  return { label: "active", className: "border-accent/30 bg-accent-soft text-accent-ink" };
}

/**
 * Displays a run's `providerHistory` timeline on the task run details panel (#BIT-301): every
 * provider/model visit, its level, timestamps in local time, and why the run moved on.
 */
export function TaskRunProviderHistory({ history, now = new Date() }: TaskRunProviderHistoryProps) {
  if (!history || history.length === 0) return null;

  return (
    <div
      data-testid="t3-provider-history"
      className="flex flex-col gap-1.5 rounded-md border border-rule bg-paper px-2.5 py-2 text-2xs text-ink-2"
    >
      <div className="flex items-center gap-1.5 font-semibold text-ink">
        <ArrowRightLeft size={11} aria-hidden="true" className="text-ink-3" />
        <span>Provider history</span>
      </div>
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
        {history.map((visit, index) => {
          const providerName = formatFailoverProviderName(visit.providerInstanceId, visit.model);
          const outcome = describeVisitOutcome(visit);
          return (
            <li
              key={`${visit.providerInstanceId}:${visit.model}:${visit.startedAt}:${String(index)}`}
              data-testid={`provider-history-item-${String(index)}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded bg-paper-2 px-2 py-1"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="font-semibold text-ink">{providerName}</span>
                <code className="font-mono text-ink-2">{visit.model}</code>
                {visit.levelKey && (
                  <span className="rounded bg-paper px-1 py-0.5 font-mono text-ink-3">{visit.levelKey}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center rounded-pill border px-1.5 py-0.5 text-2xs font-medium ${outcome.className}`}
                >
                  {outcome.label}
                </span>
                <time
                  dateTime={visit.startedAt}
                  title={`Started ${formatFullTimestamp(visit.startedAt)}${visit.leftAt ? ` · Left ${formatFullTimestamp(visit.leftAt)}` : ""}`}
                  className="font-mono text-ink-3"
                >
                  {formatLocalResetTime(visit.startedAt, now)}
                  {visit.leftAt ? `–${formatLocalResetTime(visit.leftAt, now)}` : ""}
                </time>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
