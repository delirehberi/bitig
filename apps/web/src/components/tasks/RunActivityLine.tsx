import type { RunActivity } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { formatRunElapsed } from "./t3-run-usage";

export function RunActivityLine({ activity, now }: { readonly activity: RunActivity; readonly now: Date }) {
  const lastActivity = `Last activity ${formatTimeAgo(activity.lastEventAt, now)} (${formatFullTimestamp(activity.lastEventAt)})`;
  return (
    <span
      className={`inline-flex min-w-0 items-center gap-1.5 ${activity.stuck ? "text-amber-800 dark:text-amber-300" : ""}`}
      title={activity.stuck ? `${activity.stuck.summary}. ${lastActivity}` : lastActivity}
      data-testid="run-live-line"
      data-stuck={activity.stuck?.reason}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      <span className="truncate">{activity.stuck ? `Possibly stuck · ${activity.label}` : activity.label}</span>
      <span aria-hidden="true">·</span>
      <time dateTime={activity.startedAt} data-last-event-at={activity.lastEventAt}>
        {formatRunElapsed(Math.max(0, now.getTime() - Date.parse(activity.startedAt)))}
      </time>
    </span>
  );
}
