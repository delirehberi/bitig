import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import type { TaskCommentsT3Context } from "../TaskComments";
import { waitingChipLabel } from "./utils";

export function WaitingChip({
  t3,
  needsHuman,
  lastActivityAt,
  now = new Date(),
}: {
  readonly t3: TaskCommentsT3Context | undefined;
  readonly needsHuman: string | undefined;
  readonly lastActivityAt?: string | undefined;
  readonly now?: Date | undefined;
}) {
  return (
    <span
      data-testid="task-waiting-chip"
      className="inline-flex items-center gap-1.5 rounded-pill border border-accent/30 bg-accent-soft px-2.5 py-0.5 text-2xs font-semibold text-accent-ink"
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      <span>{waitingChipLabel(t3, needsHuman)}</span>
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
