import type { WorkQueue, WorkQueueEntry } from "@bitig/core";
import { startReadyChildrenInT3 } from "../../t3/service";
import { formatAllProvidersAtLimit } from "../provider-wait";
import { queueStore, TERMINAL_ENTRIES, type WorkQueueDispatchDeps } from "./context";
import { runningEntry, updateEntry } from "./entries";

type BatchResult = Awaited<ReturnType<typeof startReadyChildrenInT3>>;

function holdEntry(deps: WorkQueueDispatchDeps, item: WorkQueueEntry, reason: string | null) {
  return updateEntry(deps, item, item.state === "ready" ? "waiting" : item.state, reason);
}

async function applyBatch(deps: WorkQueueDispatchDeps, result: BatchResult, lane: readonly WorkQueueEntry[]) {
  const started = new Set(result.started.filter((child) => !child.queued).map((child) => child.taskId));
  const held = new Map(result.skipped.map((child) => [child.taskId, child]));
  for (const item of lane) {
    if (started.has(item.taskId)) await runningEntry(deps, item);
    else if (item.state !== "running" && held.has(item.taskId)) {
      const skip = held.get(item.taskId);
      const reason = skip?.providersUnavailable
        ? formatAllProvidersAtLimit(skip.providersUnavailableUntil)
        : (skip?.detail ?? null);
      await holdEntry(deps, item, reason);
    }
  }
}

/**
 * Starts the next ready batch under a queue umbrella whose session is idle (`finished`) with queue
 * children still waiting. The started children resume the umbrella once they end, as if it had
 * called `start_ready_children` itself; children still held keep their reason on the queue entry.
 */
export async function startIdleUmbrellaChildren(
  deps: WorkQueueDispatchDeps,
  queue: WorkQueue,
  umbrellaTaskId: string,
): Promise<void> {
  const lane = async (): Promise<WorkQueueEntry[]> =>
    (await queueStore(deps).listEntries(queue.id)).filter(
      (item) => item.umbrellaTaskId === umbrellaTaskId && !TERMINAL_ENTRIES.has(item.state) && item.state !== "merged",
    );
  let result: BatchResult;
  try {
    result = await startReadyChildrenInT3(deps.t3, { parentTaskRef: umbrellaTaskId, actor: queue.createdBy });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    for (const item of await lane()) {
      if (item.state !== "running") await holdEntry(deps, item, message);
    }
    return;
  }
  await applyBatch(deps, result, await lane());
}
