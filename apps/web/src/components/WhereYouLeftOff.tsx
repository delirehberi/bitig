import {
  taskCode,
  whileYouWereAway,
  type AgentRun,
  type Project,
  type WhileAwayGroup,
  type WhileAwayOutcome,
  type WhileYouWereAway,
  type Task,
} from "@bitig/core";
import { useEffect, useMemo, useState } from "react";
import { apiJson } from "../services/multi-user/http";
import { Link } from "../routing/Link";
import { taskHref, useLocationHref } from "../routing/router";

interface WhereYouLeftOffProps {
  readonly enabled: boolean;
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
  readonly runs: readonly AgentRun[];
  readonly waitingTaskIds: readonly string[];
  readonly stuckTaskIds: readonly string[];
  readonly lastDismissedAt?: string | null | undefined;
  readonly onDismiss?: (() => Promise<string>) | undefined;
}

const OUTCOME_LABELS: Record<WhileAwayOutcome, string> = {
  finished: "Finished",
  stuck: "Stuck or failed",
  waiting: "Waiting for you",
  working: "Still working",
};

const OUTCOMES: readonly WhileAwayOutcome[] = ["finished", "stuck", "waiting", "working"];
const CURSOR_PATH = "/api/me/where-you-left-off";
const DISMISS_PATH = `${CURSOR_PATH}/dismiss`;

interface CursorResponse {
  readonly lastDismissedAt: string;
}

function useSummaryCursor(
  enabled: boolean,
  cursorOverride: string | null | undefined,
  onDismiss: (() => Promise<string>) | undefined,
) {
  const [lastDismissedAt, setLastDismissedAt] = useState<string | null | undefined>(cursorOverride);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!enabled || cursorOverride !== undefined) return;
    const controller = new AbortController();
    apiJson<CursorResponse>(CURSOR_PATH, { signal: controller.signal })
      .then(({ lastDismissedAt: loaded }) => {
        if (!controller.signal.aborted) setLastDismissedAt(loaded);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not load summary");
      });
    return () => {
      controller.abort();
    };
  }, [enabled, cursorOverride]);

  async function dismiss(): Promise<void> {
    setError(undefined);
    try {
      const response = onDismiss
        ? { lastDismissedAt: await onDismiss() }
        : await apiJson<CursorResponse>(DISMISS_PATH, { method: "POST" });
      setLastDismissedAt(response.lastDismissedAt);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : "Could not dismiss summary");
    }
  }

  return { lastDismissedAt, error, dismiss };
}

function groupCount(groups: readonly WhileAwayGroup[]): number {
  return groups.reduce((total, group) => total + group.tasks.length, 0);
}

function OutcomeGroup({
  outcome,
  groups,
  locationHref,
}: {
  readonly outcome: WhileAwayOutcome;
  readonly groups: readonly WhileAwayGroup[];
  readonly locationHref: string;
}) {
  const count = groupCount(groups);
  if (count === 0) return null;
  const headingId = `while-away-${outcome}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3
        id={headingId}
        aria-label={`${OUTCOME_LABELS[outcome]} ${String(count)}`}
        className="m-0 flex items-center gap-2 font-display text-sm font-semibold text-ink"
      >
        {OUTCOME_LABELS[outcome]}
        <span className="rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs text-ink-2">{count}</span>
      </h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {groups.map((group) => (
          <li key={group.umbrella.id} className="flex flex-col gap-1">
            {group.tasks.some((item) => item.task.id !== group.umbrella.id) && (
              <p className="m-0 text-xs font-semibold text-ink-2">{group.umbrella.title}</p>
            )}
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {group.tasks.map(({ task, project }) => (
                <li key={task.id}>
                  <Link
                    href={taskHref(taskCode(task, project) ?? task.id, locationHref)}
                    aria-label={`${task.title} Open`}
                    className="flex min-w-0 items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm font-semibold text-ink hover:bg-paper-3 hover:text-accent-ink focus-visible:outline-focus"
                  >
                    <span className="min-w-0 truncate">{task.title}</span>
                    <span className="shrink-0 text-xs text-accent-ink">Open</span>
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SummaryPanel({
  summary,
  locationHref,
  onDismiss,
}: {
  readonly summary: WhileYouWereAway;
  readonly locationHref: string;
  readonly onDismiss: () => Promise<void>;
}) {
  return (
    <section
      aria-label="While you were away"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 font-display text-lg font-semibold text-ink">While you were away</h2>
        <button
          type="button"
          onClick={() => {
            void onDismiss();
          }}
          className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-sm font-semibold text-ink-2 hover:bg-paper-3 focus-visible:outline-focus"
        >
          Dismiss
        </button>
      </header>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {OUTCOMES.map((outcome) => (
          <OutcomeGroup key={outcome} outcome={outcome} groups={summary[outcome]} locationHref={locationHref} />
        ))}
      </div>
    </section>
  );
}

export function WhereYouLeftOff({
  enabled,
  projects,
  tasks,
  runs,
  waitingTaskIds,
  stuckTaskIds,
  lastDismissedAt: cursorOverride,
  onDismiss,
}: WhereYouLeftOffProps) {
  const locationHref = useLocationHref();
  const cursor = useSummaryCursor(enabled, cursorOverride, onDismiss);

  const summary = useMemo(
    () =>
      cursor.lastDismissedAt
        ? whileYouWereAway({
            projects,
            tasks,
            runs,
            lastDismissedAt: cursor.lastDismissedAt,
            waitingTaskIds,
            stuckTaskIds,
          })
        : undefined,
    [projects, tasks, runs, cursor.lastDismissedAt, waitingTaskIds, stuckTaskIds],
  );

  if (!enabled) return null;
  if (cursor.error !== undefined) {
    return (
      <p role="alert" className="m-0 rounded-md border border-danger/40 bg-danger-soft p-3 text-sm text-danger">
        Could not load your dashboard summary: {cursor.error}
      </p>
    );
  }
  if (summary === undefined || OUTCOMES.every((outcome) => groupCount(summary[outcome]) === 0)) return null;

  return <SummaryPanel summary={summary} locationHref={locationHref} onDismiss={cursor.dismiss} />;
}
