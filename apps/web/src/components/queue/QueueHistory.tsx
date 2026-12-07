import { useEffect, useState } from "react";
import { isOpenWorkQueueState, representativeWorkQueueEntries } from "@bitig/core";
import { useRealtimeEvent } from "../../hooks/useRealtime";
import { Link } from "../../routing/Link";
import { taskHref } from "../../routing/router";
import { fetchAllWorkQueues, type WorkQueueView } from "../../services/work-queue";
import { QUEUE_STATE_LABELS, queueTitle } from "../dashboard/work-queue-model";

const BADGE_CLASS = "rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs font-semibold text-ink-2";
const HISTORY_LOAD_FAILURE = "Could not load the work queue history";

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : HISTORY_LOAD_FAILURE;
}

function QueueHistoryList({ queues }: { readonly queues: readonly WorkQueueView[] }) {
  return (
    <ul aria-label="Finished queues" className="m-0 flex list-none flex-col gap-3 p-0">
      {queues.map((queue) => (
        <li key={queue.id} className="flex flex-col gap-2 border-t border-rule pt-3 first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-words text-sm font-semibold text-ink">{queueTitle(queue.prompt)}</span>
            <span className={BADGE_CLASS}>{QUEUE_STATE_LABELS[queue.state]}</span>
          </div>
          <ul aria-label="Queued tasks" className="m-0 flex list-none flex-wrap gap-2 p-0 text-xs">
            {representativeWorkQueueEntries(queue.entries).map((entry) => {
              const taskRef = entry.taskCode ?? entry.taskId;
              return (
                <li key={entry.id}>
                  <Link href={taskHref(taskRef)} className="font-mono font-semibold text-accent-ink hover:underline">
                    {taskRef}
                  </Link>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/**
 * Queue page history (#BIT-342): finished and cancelled queues, in the order the worker lists them.
 * Reloads when a queue changes state, so a queue that just finished moves here.
 */
export function QueueHistory() {
  const [queues, setQueues] = useState<readonly WorkQueueView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchAllWorkQueues(controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        setQueues(list.filter((queue) => !isOpenWorkQueueState(queue.state)));
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(errorMessage(error));
      });
    return () => {
      controller.abort();
    };
  }, [reloadToken]);

  useRealtimeEvent((event) => {
    if (event.type === "work_queue.updated") {
      setReloadToken((token) => token + 1);
    }
  });

  return (
    <section
      aria-labelledby="queue-history-heading"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <h2 id="queue-history-heading" className="m-0 font-display text-lg font-semibold text-ink">
        History
      </h2>

      {loadError && (
        <p role="alert" className="m-0 text-sm text-danger">
          {loadError}
        </p>
      )}
      {queues === null && !loadError && <p className="m-0 text-sm text-ink-2">Loading history…</p>}
      {queues?.length === 0 && <p className="m-0 text-sm text-ink-2">No finished or cancelled queues yet.</p>}
      {queues && queues.length > 0 && <QueueHistoryList queues={queues} />}
    </section>
  );
}
