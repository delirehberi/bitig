import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { TASK_RUN_BADGE_LABELS, type TaskRunBadge as TaskRunBadgeModel, type TaskRunBadgeKind } from "./task-run-liveness";

const BADGE_CLASSES: Record<TaskRunBadgeKind, string> = {
  working: "border-accent/40 bg-accent-soft text-accent-ink",
  possibly_stuck: "border-danger/40 bg-danger-soft text-danger",
  waiting_for_you: "border-accent/30 bg-accent-soft text-accent-ink",
  failed: "border-danger/40 bg-danger-soft text-danger",
  stopped: "border-rule bg-paper-3 text-ink-3",
};

/** Small run status for task cards and the task header: state plus the age of its last activity. */
export function TaskRunBadge({
  badge,
  now = new Date(),
  className = "",
}: {
  readonly badge: TaskRunBadgeModel;
  readonly now?: Date | undefined;
  readonly className?: string | undefined;
}) {
  const { kind, lastActivityAt } = badge;
  return (
    <span
      data-testid="task-run-badge"
      data-kind={kind}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-pill border px-2 py-0.5 text-2xs font-semibold ${BADGE_CLASSES[kind]} ${className}`}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      <span>{TASK_RUN_BADGE_LABELS[kind]}</span>
      {lastActivityAt !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <time dateTime={lastActivityAt} title={formatFullTimestamp(lastActivityAt)} className="font-normal">
            {formatTimeAgo(lastActivityAt, now)}
          </time>
        </>
      )}
    </span>
  );
}
