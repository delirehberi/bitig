import { Pin } from "lucide-react";
import type { ProjectT3Thread } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";

export interface ConversationSummaryProps {
  readonly thread: ProjectT3Thread;
}

/** The distilled summary, pinned above the messages so the outcome stays visible (#BIT-276). */
export function ConversationSummary({ thread }: ConversationSummaryProps) {
  const { distillSummary } = thread;
  if (distillSummary === undefined) return null;
  return (
    <section
      aria-label="Conversation summary"
      className="flex shrink-0 flex-col gap-1 border-b border-rule bg-paper-2 px-4 py-2.5 md:px-6"
    >
      <div className="flex flex-wrap items-center gap-1.5 text-2xs font-semibold text-ink-2">
        <Pin size={11} aria-hidden="true" className="text-accent-ink" />
        <span>Summary</span>
        {thread.distilledAt !== undefined && (
          <>
            <span className="font-normal text-ink-3">·</span>
            <time
              dateTime={thread.distilledAt}
              title={formatFullTimestamp(thread.distilledAt)}
              className="font-normal text-ink-3"
            >
              distilled {formatTimeAgo(thread.distilledAt)}
            </time>
          </>
        )}
      </div>
      <p className="m-0 whitespace-pre-line text-xs text-ink">{distillSummary}</p>
    </section>
  );
}
