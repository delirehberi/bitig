import type { RunMilestone } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { milestoneView } from "./milestone-view";

/** One milestone as a single line, expandable when there is more to read. */
export function MilestoneRow({ milestone }: { readonly milestone: RunMilestone }) {
  const view = milestoneView(milestone.detail);
  const Icon = view.icon;
  const line = (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle">
      <Icon size={12} aria-hidden="true" className={`shrink-0 ${view.iconClass}`} />
      <span className="truncate text-ink-2">{view.line}</span>
      <span aria-hidden="true">·</span>
      <time className="shrink-0" dateTime={milestone.updatedAt} title={formatFullTimestamp(milestone.updatedAt)}>
        {formatTimeAgo(milestone.updatedAt)}
      </time>
    </span>
  );

  return (
    <li data-testid="run-milestone" data-kind={milestone.detail.kind} className="min-w-0">
      {view.more.length === 0 ? (
        <div className="flex pl-4">{line}</div>
      ) : (
        <details>
          <summary className="flex cursor-pointer items-center gap-1 focus-visible:outline-focus">
            <span aria-hidden="true" className="w-3 shrink-0 text-center">›</span>
            {line}
          </summary>
          <div className="ml-4 mt-1 border-l border-rule pl-3">
            {view.more.map((text, index) => (
              <p key={index} className="m-0 whitespace-pre-wrap break-words">
                {text}
              </p>
            ))}
          </div>
        </details>
      )}
    </li>
  );
}
