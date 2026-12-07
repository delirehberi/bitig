import { TriangleAlert } from "lucide-react";
import { runPauseLabel, type AgentRun } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { isBusyRunState, isPossiblyStuck } from "./task-run-liveness";
import { usePrefersReducedMotion } from "./usePrefersReducedMotion";
import { useRunActivity } from "../../hooks/useRunActivity";
import { RunActivityLine } from "./RunActivityLine";
import { useRunControlNotice } from "../../hooks/useRunControlNotice";

const DOT_COUNT = 3;
const DOT_STAGGER_MS = 150;

export interface TaskRunActivityRowProps {
  /** The task's current run; the row shows nothing unless the run is busy. */
  readonly run: AgentRun | null | undefined;
  readonly agentName: string;
  /** Ticket code of the child task an umbrella run waits on, when it is known. */
  readonly waitingForCode?: string | undefined;
  readonly lastActivityAt: string | undefined;
  readonly now?: Date | undefined;
}

/**
 * The "agent is working" row at the bottom of the task timeline, above the composer (BIT-253). It is
 * an announced status for assistive tech. Under reduced motion the dots stay still, and a run that
 * has been silent too long turns into a static warning.
 */
function resolvePauseOrNotice(run: AgentRun | null | undefined, notice: string | null | undefined): string | undefined {
  if (!run) return undefined;
  return runPauseLabel(run) ?? notice ?? undefined;
}

function shouldShowModel(model: string | undefined, agentName: string): boolean {
  return model !== undefined && model.trim() !== "" && model.toLowerCase() !== agentName.toLowerCase();
}

function ActivityIndicator({
  stuck,
  prefersReducedMotion,
}: {
  readonly stuck: boolean;
  readonly prefersReducedMotion: boolean;
}) {
  if (stuck) {
    return <TriangleAlert size={12} aria-hidden="true" className="shrink-0 text-danger" />;
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1" aria-hidden="true">
      {Array.from({ length: DOT_COUNT }, (_, index) => (
        <span
          key={index}
          data-testid="task-run-activity-dot"
          className={`size-1.5 rounded-full bg-accent ${prefersReducedMotion ? "" : "bitig-typing-dot"}`}
          style={prefersReducedMotion ? undefined : { animationDelay: `${String(index * DOT_STAGGER_MS)}ms` }}
        />
      ))}
    </span>
  );
}

export function TaskRunActivityRow(props: TaskRunActivityRowProps) {
  const { run } = props;
  const runId = run ? run.id : undefined;
  const live = useRunActivity(runId);
  const notice = useRunControlNotice(runId);
  const label = resolvePauseOrNotice(run, notice);
  if (label) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="task-run-activity"
        className="ml-9 max-w-full truncate px-3 py-1.5 text-2xs text-ink-2"
      >
        {label}
      </div>
    );
  }
  if (!run || !isBusyRunState(run.state) || live.ended) return null;
  if (!live.activity) return <FallbackTaskRunActivityRow {...props} />;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="task-run-activity"
      data-state={run.state}
      className="ml-9 inline-flex max-w-full self-start px-3 py-1.5 text-2xs text-ink-2"
    >
      <RunActivityLine activity={live.activity} now={props.now ?? live.now} />
    </div>
  );
}

function fallbackRowPresentation(stuck: boolean, prefersReducedMotion: boolean) {
  return {
    motion: stuck || prefersReducedMotion ? "static" : "animated",
    toneClass: stuck ? "border-danger/40 bg-danger-soft text-danger" : "border-rule bg-paper-2 text-ink-3",
    messageClass: stuck ? "font-semibold text-danger" : "font-medium text-ink-2",
    modelClass: stuck ? "font-mono text-danger/80" : "font-mono text-ink-3",
  };
}

function FallbackTaskRunActivityRow({
  run,
  agentName,
  waitingForCode,
  lastActivityAt,
  now = new Date(),
}: TaskRunActivityRowProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  if (!run || !isBusyRunState(run.state)) return null;

  const stuck = isPossiblyStuck(run.state, lastActivityAt, now);
  const message = stuck ? `${agentName} is possibly stuck` : statusMessage(run.state, agentName, waitingForCode);
  const styles = fallbackRowPresentation(stuck, prefersReducedMotion);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="task-run-activity"
      data-state={run.state}
      data-stuck={stuck ? "true" : "false"}
      data-motion={styles.motion}
      className={`ml-9 inline-flex flex-wrap items-center gap-2 self-start rounded-md border px-3 py-1.5 text-2xs ${styles.toneClass}`}
    >
      <ActivityIndicator stuck={stuck} prefersReducedMotion={prefersReducedMotion} />
      <span className={styles.messageClass}>{message}</span>
      {shouldShowModel(run.model, agentName) && (
        <span className={styles.modelClass} data-testid="task-run-activity-model">
          {run.model}
        </span>
      )}
      {lastActivityAt !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <span>last activity</span>
          <time dateTime={lastActivityAt} title={formatFullTimestamp(lastActivityAt)}>
            {formatTimeAgo(lastActivityAt, now)}
          </time>
        </>
      )}
    </div>
  );
}

function statusMessage(state: AgentRun["state"], agentName: string, waitingForCode: string | undefined): string {
  if (state === "waiting_subagent") {
    return waitingForCode !== undefined
      ? `${agentName} is waiting for child task ${waitingForCode}…`
      : `${agentName} is waiting for a child task…`;
  }
  if (state === "queued") return `${agentName} is starting…`;
  return `${agentName} is working…`;
}
