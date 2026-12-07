import type { WorkQueue, WorkQueueEntry } from "@bitig/core";
import { now, queueStore, type WorkQueueDispatchDeps } from "./context";
import { updateEntry } from "./entries";

/** An expired host sign-in blocks every entry, so the whole queue pauses until someone reconnects. */
export async function pauseForExpiredSignIn(
  deps: WorkQueueDispatchDeps,
  queue: WorkQueue,
  { entry, at }: { entry: WorkQueueEntry; at?: number },
): Promise<void> {
  await updateEntry(deps, entry, entry.state, "T3 sign-in expired; reconnect before resuming the queue");
  const paused = await queueStore(deps).transitionQueue(queue.id, "paused", at ?? now(deps));
  await deps.t3.publishRealtime?.({ type: "work_queue.updated", queue: paused });
}
