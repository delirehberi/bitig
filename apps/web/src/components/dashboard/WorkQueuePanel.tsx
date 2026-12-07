import { useEffect, useState } from "react";
import { useRealtimeEvent } from "../../hooks/useRealtime";
import { useRunProfiles } from "../../domain/run-profiles";
import {
  cancelWorkQueue,
  fetchWorkQueues,
  pauseWorkQueue,
  resumeWorkQueue,
  retryWorkQueueItem,
  skipWorkQueueItem,
  type WorkQueueEntryView,
  type WorkQueueView,
} from "../../services/work-queue";
import { WorkQueueCard } from "./WorkQueueCard";
import { applyEntryUpdate, applyQueueUpdate, applyRealtimeEvent } from "./work-queue-model";

export interface WorkQueuePanelProps {
  /** False outside Cloudflare mode or without a connected T3 host: the panel stays hidden. */
  readonly enabled: boolean;
}

/** Keys of in-flight actions, so each button is disabled while its request runs. */
function actionKey(kind: "queue" | "item", id: string, action: string): string {
  return `${kind}:${id}:${action}`;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function useLoadedWorkQueues(enabled: boolean) {
  const [queues, setQueues] = useState<readonly WorkQueueView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetchWorkQueues(controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        setQueues(list);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setLoadError(errorMessage(error, "Could not load the work queues"));
      });
    return () => {
      controller.abort();
    };
  }, [enabled, reloadToken]);

  function reload(): void {
    setReloadToken((token) => token + 1);
  }

  useRealtimeEvent((event) => {
    if (queues === null) {
      if (loadError !== null) reload();
      return;
    }
    const next = applyRealtimeEvent(queues, event);
    if (next === null) reload();
    else if (next !== queues) setQueues(next);
  });

  return { queues, setQueues, loadError, reload };
}

function useWorkQueueActions(
  queues: readonly WorkQueueView[] | null,
  applyResponse: (next: readonly WorkQueueView[] | null) => void,
) {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);

  async function run(key: string, task: () => Promise<void>): Promise<void> {
    setPending((current) => new Set([...current, key]));
    setActionError(null);
    try {
      await task();
    } catch (error: unknown) {
      setActionError(errorMessage(error, "The change did not go through"));
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  function handleQueueAction(queue: WorkQueueView, action: "pause" | "resume" | "cancel"): void {
    const request = { pause: pauseWorkQueue, resume: resumeWorkQueue, cancel: cancelWorkQueue }[action];
    void run(actionKey("queue", queue.id, action), async () => {
      const updated = await request(queue.id);
      applyResponse(queues === null ? null : applyQueueUpdate(queues, updated));
    });
  }

  function handleSkip(entry: WorkQueueEntryView): void {
    void run(actionKey("item", entry.id, "skip"), async () => {
      const updated = await skipWorkQueueItem(entry.id);
      applyResponse(queues === null ? null : applyEntryUpdate(queues, updated));
    });
  }

  function handleRetry(entry: WorkQueueEntryView, level?: string): void {
    void run(actionKey("item", entry.id, "retry"), async () => {
      const updated = await retryWorkQueueItem(entry.id, level);
      applyResponse(queues === null ? null : applyEntryUpdate(queues, updated));
    });
  }

  return { pending, actionError, handleQueueAction, handleSkip, handleRetry };
}

/**
 * Dashboard queue panel (#BIT-206): open work queues with lane progress, each item's state and waiting
 * reason, and the pause, resume, cancel, skip and retry controls. Lists stay current through the
 * realtime socket; a change the panel cannot place (an unknown queue) reloads the list.
 */
export function WorkQueuePanel({ enabled }: WorkQueuePanelProps) {
  const { levels } = useRunProfiles();
  const { queues, setQueues, loadError, reload } = useLoadedWorkQueues(enabled);

  function applyResponse(next: readonly WorkQueueView[] | null): void {
    if (next === null) reload();
    else setQueues(next);
  }

  const { pending, actionError, handleQueueAction, handleSkip, handleRetry } = useWorkQueueActions(
    queues,
    applyResponse,
  );

  if (!enabled) return null;

  return (
    <section
      aria-labelledby="work-queues-heading"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <h2 id="work-queues-heading" className="m-0 font-display text-lg font-semibold text-ink">
        Active queues
      </h2>

      {loadError && (
        <p role="alert" className="m-0 text-sm text-danger">
          {loadError}
        </p>
      )}
      {actionError && (
        <p role="alert" className="m-0 text-sm text-danger">
          {actionError}
        </p>
      )}
      {queues === null && !loadError && <p className="m-0 text-sm text-ink-2">Loading work queues…</p>}
      {queues?.length === 0 && (
        <p className="m-0 text-sm text-ink-2">No open work queues. Queue tasks from the prompt above.</p>
      )}

      {queues?.map((queue) => (
        <WorkQueueCard
          key={queue.id}
          queue={queue}
          levels={levels}
          pending={pending}
          onQueueAction={handleQueueAction}
          onSkip={handleSkip}
          onRetry={handleRetry}
        />
      ))}
    </section>
  );
}
