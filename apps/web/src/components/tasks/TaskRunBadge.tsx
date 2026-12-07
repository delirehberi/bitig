import { ExternalLink } from "lucide-react";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import {
  TASK_RUN_BADGE_LABELS,
  type TaskRunBadge as TaskRunBadgeModel,
  type TaskRunBadgeKind,
} from "./task-run-liveness";
import { useRunActivity } from "../../hooks/useRunActivity";
import { RunActivityLine } from "./RunActivityLine";

const BADGE_CLASSES: Record<TaskRunBadgeKind, string> = {
  working: "border-accent/40 bg-accent-soft text-accent-ink",
  failover_active: "border-accent/40 bg-accent-soft text-accent-ink",
  retrying: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  paused_limit: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  paused: "border-rule bg-paper-2 text-ink-2",
  possibly_stuck: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  waiting_for_you: "border-accent/30 bg-accent-soft text-accent-ink",
  turn_ended: "border-dashed border-rule-strong bg-paper-2 text-ink",
  failed: "border-danger/40 bg-danger-soft text-danger",
  stopped: "border-rule bg-paper-3 text-ink-3",
};

interface TaskRunBadgeProps {
  readonly badge: TaskRunBadgeModel;
  readonly now?: Date | undefined;
  readonly className?: string | undefined;
}

function BadgeThreadLink({ href }: { readonly href: string }) {
  return (
    <>
      <span aria-hidden="true">·</span>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Open T3 thread"
        title="Open T3 thread"
        className="inline-flex items-center gap-0.5 font-semibold text-accent-ink underline-offset-2 hover:underline focus-visible:outline-focus"
      >
        <span>T3</span>
        <ExternalLink size={10} aria-hidden="true" className="shrink-0" />
      </a>
    </>
  );
}

function StaticTaskRunBadge({
  badge,
  now,
  className,
}: {
  readonly badge: TaskRunBadgeModel;
  readonly now: Date;
  readonly className: string;
}) {
  const { kind, label, tooltip, lastActivityAt, threadLink } = badge;
  const dotClass =
    kind === "turn_ended"
      ? "size-1.5 shrink-0 rounded-full border border-current"
      : "size-1.5 shrink-0 rounded-full bg-current";
  return (
    <span
      data-testid="task-run-badge"
      data-kind={kind}
      title={tooltip}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-pill border px-2 py-0.5 text-2xs font-semibold ${BADGE_CLASSES[kind]} ${className}`}
    >
      <span className={dotClass} aria-hidden="true" />
      <span>{label ?? TASK_RUN_BADGE_LABELS[kind]}</span>
      {lastActivityAt !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <time dateTime={lastActivityAt} title={formatFullTimestamp(lastActivityAt)} className="font-normal">
            {formatTimeAgo(lastActivityAt, now)}
          </time>
        </>
      )}
      {threadLink !== undefined && <BadgeThreadLink href={threadLink} />}
    </span>
  );
}

/** Small run status for task cards and the task header: state plus optional activity age and thread link. */
export function TaskRunBadge({ badge, now = new Date(), className = "" }: TaskRunBadgeProps) {
  const live = useRunActivity(badge.runId);
  const canUseLive = badge.kind !== "paused";
  if (canUseLive && badge.runId && live.ended) return null;
  if (canUseLive && live.activity) {
    return (
      <span
        data-testid="task-run-badge"
        data-kind={live.activity.stuck ? "possibly_stuck" : "working"}
        className={`inline-flex max-w-full text-2xs font-semibold text-accent-ink ${className}`}
      >
        <RunActivityLine activity={live.activity} now={now} />
      </span>
    );
  }
  return <StaticTaskRunBadge badge={badge} now={now} className={className} />;
}
