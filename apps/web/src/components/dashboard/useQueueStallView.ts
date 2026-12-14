import { representativeWorkQueueEntries, type WorkStallAction } from "@bitig/core";
import { useCallback, useMemo, useState } from "react";
import { useOptionalAuth } from "../../auth/useAuth";
import { useWorkStallsContext } from "../../domain/work-stalls-context";
import type { WorkQueueEntryView, WorkQueueView } from "../../services/work-queue";
import type { WorkStallView } from "../../services/work-stalls";

function countQueueStalls(
  queues: readonly WorkQueueView[] | null,
  stallByQueueId: ReadonlyMap<string, WorkStallView>,
  stallForEntry: (entry: WorkQueueEntryView) => WorkStallView | undefined,
): number {
  if (!queues) return 0;
  const ids = new Set<string>();
  for (const queue of queues) {
    const qStall = stallByQueueId.get(queue.id);
    if (qStall) ids.add(qStall.id);
    for (const entry of representativeWorkQueueEntries(queue.entries)) {
      const eStall = stallForEntry(entry);
      if (eStall) ids.add(eStall.id);
    }
  }
  return ids.size;
}

function queueHasStall(
  queue: WorkQueueView,
  stallByQueueId: ReadonlyMap<string, WorkStallView>,
  stallForEntry: (entry: WorkQueueEntryView) => WorkStallView | undefined,
): boolean {
  if (stallByQueueId.has(queue.id)) return true;
  return representativeWorkQueueEntries(queue.entries).some((entry) => stallForEntry(entry) !== undefined);
}

export function useQueueStallView(queues: readonly WorkQueueView[] | null, reload: () => void) {
  const auth = useOptionalAuth();
  const canActOnStall = auth?.currentRole !== "viewer";
  const {
    stallByQueueId,
    stallByQueueEntryId,
    stallByTaskId,
    busyStallId,
    actionError: stallError,
    actOnStall,
  } = useWorkStallsContext();
  const [stalledOnly, setStalledOnly] = useState(false);

  const stallForEntry = useCallback(
    (entry: WorkQueueEntryView) => stallByQueueEntryId.get(entry.id) ?? stallByTaskId.get(entry.taskId),
    [stallByQueueEntryId, stallByTaskId],
  );
  const handleStallAction = useCallback(
    (stallId: string, action: WorkStallAction) => {
      void actOnStall(stallId, action).then(reload);
    },
    [actOnStall, reload],
  );
  const stalledCount = useMemo(
    () => countQueueStalls(queues, stallByQueueId, stallForEntry),
    [queues, stallByQueueId, stallForEntry],
  );
  const visibleQueues = useMemo(() => {
    if (!queues || !stalledOnly) return queues;
    return queues.filter((queue) => queueHasStall(queue, stallByQueueId, stallForEntry));
  }, [queues, stalledOnly, stallByQueueId, stallForEntry]);

  return {
    canActOnStall,
    stallByQueueId,
    busyStallId,
    stallError,
    stalledOnly,
    setStalledOnly,
    stallForEntry,
    handleStallAction,
    stalledCount,
    visibleQueues,
  };
}
