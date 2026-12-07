import { isOpenWorkQueueState, isRepresentativeWorkQueueEntry } from "@bitig/core";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import type { WorkQueueEntryView, WorkQueueView } from "../../services/work-queue";
import { QUEUE_STATE_LABELS, queueTitle } from "./work-queue-model";

interface QueueSummaryProps {
  /** Every queue of the workspace; the summary shows the one that is running or open. */
  readonly queues: readonly WorkQueueView[];
}

interface QueueProgress {
  readonly done: number;
  /** Entries that will run: skipped and cancelled attempts are left out. */
  readonly total: number;
  /** Distinct lanes (one per project) among the entries that will run. */
  readonly lanes: number;
}

const PERCENT = 100;

/** The open queue to summarise: an `active` one first, then the most recently updated. */
function pickActiveQueue(queues: readonly WorkQueueView[]): WorkQueueView | undefined {
  const open = queues
    .filter((queue) => isOpenWorkQueueState(queue.state))
    .sort(
      (a, b) =>
        Number(b.state === "active") - Number(a.state === "active") || b.updatedAt.localeCompare(a.updatedAt),
    );
  return open[0];
}

/** Done, total and lanes for one queue. A task retried after a failure counts once, by its latest attempt. */
function queueProgress(entries: readonly WorkQueueEntryView[]): QueueProgress {
  const counted = entries.filter(
    (entry) =>
      entry.state !== "skipped" &&
      entry.state !== "cancelled" &&
      isRepresentativeWorkQueueEntry(entry, entries),
  );
  return {
    done: counted.filter((entry) => entry.state === "done").length,
    total: counted.length,
    lanes: new Set(counted.map((entry) => entry.lane)).size,
  };
}

function EmptyQueueSummary() {
  return (
    <section
      aria-labelledby="queue-summary-heading"
      className="flex flex-col gap-3 rounded-lg border border-dashed border-rule bg-paper-2 p-4"
    >
      <h2 id="queue-summary-heading" className="m-0 font-display text-base font-semibold text-ink">
        Queue
      </h2>
      <p className="m-0 text-sm text-ink-3">No queue running</p>
      <Link
        href={hrefFor({ name: "queue", focusPrompt: true })}
        className="self-start text-sm font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
      >
        Start work
      </Link>
    </section>
  );
}

/** Compact card for the running queue on the Overview, or a prompt to start one. */
export function QueueSummary({ queues }: QueueSummaryProps) {
  const queue = pickActiveQueue(queues);

  if (queue === undefined) {
    return <EmptyQueueSummary />;
  }

  const progress = queueProgress(queue.entries);
  const percent = progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * PERCENT);
  const laneWord = progress.lanes === 1 ? "lane" : "lanes";

  return (
    <section
      aria-labelledby="queue-summary-heading"
      className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-4 shadow-xs"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="queue-summary-heading" className="m-0 min-w-0 truncate font-display text-base font-semibold text-ink">
          {queueTitle(queue.prompt)}
        </h2>
        <span className="shrink-0 rounded-pill bg-paper-3 px-2 py-0.5 text-2xs font-semibold text-ink-2">
          {QUEUE_STATE_LABELS[queue.state]}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Queue progress"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
        className="h-2 w-full overflow-hidden rounded-pill bg-paper-3"
      >
        <div className="h-full bg-accent transition-[width]" style={{ width: `${String(percent)}%` }} />
      </div>
      <div className="flex items-center justify-between gap-3 text-sm text-ink-2">
        <span>
          {progress.done} of {progress.total} done · {progress.lanes} {laneWord}
        </span>
        <Link
          href={hrefFor({ name: "queue" })}
          className="font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
        >
          Open →
        </Link>
      </div>
    </section>
  );
}
