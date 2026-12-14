import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { useRunProfiles } from "../../domain/run-profiles";
import { useRealtimeEvent } from "../../hooks/useRealtime";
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
import { useQueueStallView } from "./useQueueStallView";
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

function StalledFilterButton({
  stalledCount,
  stalledOnly,
  onToggle,
}: {
  readonly stalledCount: number;
  readonly stalledOnly: boolean;
  readonly onToggle: () => void;
}) {
  const activeStyle = stalledOnly
    ? "border-danger bg-danger-soft text-danger"
    : "border-rule bg-paper text-ink-2 hover:bg-paper-3 hover:text-ink";
  return (
    <button
      type="button"
      aria-pressed={stalledOnly}
      onClick={onToggle}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-pill border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-focus sm:min-h-0 sm:py-1 ${activeStyle}`}
    >
      <AlertTriangle size={13} aria-hidden="true" />
      <span>{stalledCount > 0 ? `Stalled (${String(stalledCount)})` : "Stalled"}</span>
    </button>
  );
}

function queueEmptyNotice(
  queues: readonly WorkQueueView[] | null,
  visibleCount: number,
  stalledOnly: boolean,
  loadError: string | null,
): string | null {
  if (queues === null) return loadError ? null : "Loading work queues…";
  if (queues.length === 0) return "No open work queues. Queue tasks from the prompt above.";
  if (stalledOnly && visibleCount === 0) return "No stalled queues or items.";
  return null;
}

function WorkQueueStatusMessages({
  queues,
  visibleCount,
  stalledOnly,
  loadError,
  combinedError,
}: {
  readonly queues: readonly WorkQueueView[] | null;
  readonly visibleCount: number;
  readonly stalledOnly: boolean;
  readonly loadError: string | null;
  readonly combinedError: string | null;
}) {
  const notice = queueEmptyNotice(queues, visibleCount, stalledOnly, loadError);
  return (
    <>
      {loadError && (
        <p role="alert" className="m-0 text-sm text-danger">
          {loadError}
        </p>
      )}
      {combinedError && (
        <p role="alert" className="m-0 text-sm text-danger">
          {combinedError}
        </p>
      )}
      {notice && <p className="m-0 text-sm text-ink-2">{notice}</p>}
    </>
  );
}

function WorkQueueCardsList({
  visibleQueues,
  levels,
  pending,
  stall,
  onQueueAction,
  onSkip,
  onRetry,
}: {
  readonly visibleQueues: readonly WorkQueueView[];
  readonly levels: ReturnType<typeof useRunProfiles>["levels"];
  readonly pending: ReadonlySet<string>;
  readonly stall: ReturnType<typeof useQueueStallView>;
  readonly onQueueAction: (queue: WorkQueueView, action: "pause" | "resume" | "cancel") => void;
  readonly onSkip: (entry: WorkQueueEntryView) => void;
  readonly onRetry: (entry: WorkQueueEntryView, level?: string) => void;
}) {
  return (
    <>
      {visibleQueues.map((queue) => (
        <WorkQueueCard
          key={queue.id}
          queue={queue}
          levels={levels}
          pending={pending}
          stallProps={{
            queueStall: stall.stallByQueueId.get(queue.id),
            stallForEntry: stall.stallForEntry,
            busyStallId: stall.busyStallId,
            canActOnStall: stall.canActOnStall,
            stalledOnly: stall.stalledOnly,
            onStallAction: stall.handleStallAction,
          }}
          onQueueAction={onQueueAction}
          onSkip={onSkip}
          onRetry={onRetry}
        />
      ))}
    </>
  );
}

function WorkQueuePanelHeader({
  hasQueues,
  stalledCount,
  stalledOnly,
  onToggleStalled,
}: {
  readonly hasQueues: boolean;
  readonly stalledCount: number;
  readonly stalledOnly: boolean;
  readonly onToggleStalled: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="work-queues-heading" className="m-0 font-display text-lg font-semibold text-ink">
        Active queues
      </h2>
      {hasQueues && (
        <StalledFilterButton stalledCount={stalledCount} stalledOnly={stalledOnly} onToggle={onToggleStalled} />
      )}
    </div>
  );
}

/**
 * Dashboard queue panel (#BIT-206): open work queues with lane progress, each item's state, plain-words
 * waiting reason, stalled badges/filter/actions (#BIT-457), and pause, resume, cancel, skip and retry controls.
 */
export function WorkQueuePanel({ enabled }: WorkQueuePanelProps) {
  const { levels } = useRunProfiles();
  const { queues, setQueues, loadError, reload } = useLoadedWorkQueues(enabled);
  const applyResponse = (next: readonly WorkQueueView[] | null): void => {
    if (next === null) reload();
    else setQueues(next);
  };
  const { pending, actionError, handleQueueAction, handleSkip, handleRetry } = useWorkQueueActions(
    queues,
    applyResponse,
  );
  const stall = useQueueStallView(queues, reload);

  if (!enabled) return null;
  const visibleQueues = stall.visibleQueues ?? [];
  return (
    <section
      aria-labelledby="work-queues-heading"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <WorkQueuePanelHeader
        hasQueues={(queues?.length ?? 0) > 0}
        stalledCount={stall.stalledCount}
        stalledOnly={stall.stalledOnly}
        onToggleStalled={() => {
          stall.setStalledOnly((current) => !current);
        }}
      />
      <WorkQueueStatusMessages
        queues={queues}
        visibleCount={visibleQueues.length}
        stalledOnly={stall.stalledOnly}
        loadError={loadError}
        combinedError={actionError ?? stall.stallError}
      />
      <WorkQueueCardsList
        visibleQueues={visibleQueues}
        levels={levels}
        pending={pending}
        stall={stall}
        onQueueAction={handleQueueAction}
        onSkip={handleSkip}
        onRetry={handleRetry}
      />
    </section>
  );
}
