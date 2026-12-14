import { ValidationError, type WorkQueueEntry, type WorkQueueEntryState, type WorkQueueState } from "@bitig/core";
import { assertHierarchyMutationAllowed } from "../../t3/service";
import { actorOptions, clock } from "./common";
import { decorateEntries, queueView } from "./entry-views";
import type { WorkQueueActor, WorkQueueEntryView, WorkQueueServiceDeps, WorkQueueView } from "./types";

/** Entry states a person can still skip, and that a cancel sweeps up. */
const UNSTARTED_ENTRY_STATES: ReadonlySet<WorkQueueEntryState> = new Set(["waiting", "ready"]);
const QUEUE_ACTION_TARGET_STATE = {
  pause: "paused",
  resume: "active",
  cancel: "cancelled",
} as const satisfies Record<string, WorkQueueState>;
export type WorkQueueAction = keyof typeof QUEUE_ACTION_TARGET_STATE;

/**
 * Returns a task that never started to the backlog as it was: its queue
 * umbrella is removed as parent. A task that moved elsewhere is left alone, and
 * so is one whose delegation run is active (reparenting it is refused).
 */
async function detachFromQueueUmbrella(
  deps: WorkQueueServiceDeps,
  entry: WorkQueueEntry,
  actor: WorkQueueActor,
): Promise<void> {
  if (entry.umbrellaTaskId === null) return;
  const task = await deps.t3.storage.getTask(entry.taskId);
  if (task?.parentId !== entry.umbrellaTaskId) return;
  try {
    await assertHierarchyMutationAllowed(deps.t3, { action: "reparent", taskId: task.id });
  } catch (error: unknown) {
    if (!(error instanceof ValidationError)) throw error;
    console.warn("work queue task stays under its umbrella: its delegation run is active", {
      taskId: task.id,
      umbrellaTaskId: entry.umbrellaTaskId,
    });
    return;
  }
  await deps.t3.storage.updateTask(task.id, { parentId: null }, actorOptions(actor));
}

async function cancelUnstartedEntries(
  deps: WorkQueueServiceDeps,
  queueId: string,
  { actor, now }: { actor: WorkQueueActor; now: number },
): Promise<void> {
  const entries = await deps.queueStore.listEntries(queueId);
  for (const entry of entries.filter((candidate) => UNSTARTED_ENTRY_STATES.has(candidate.state))) {
    const cancelled = await deps.queueStore.transitionEntry(entry.id, {
      to: "cancelled",
      waitingReason: "Queue cancelled",
      now,
    });
    await detachFromQueueUmbrella(deps, cancelled, actor);
  }
}

/**
 * Pauses, resumes or cancels a queue. Cancelling also cancels every entry that
 * has not started and detaches those tasks from their queue umbrella. Entries
 * that are running are left to the dispatcher's stop path.
 */
export async function changeWorkQueueState(
  deps: WorkQueueServiceDeps,
  queueId: string,
  action: WorkQueueAction,
  actor: WorkQueueActor,
): Promise<WorkQueueView> {
  const now = clock(deps);
  const queue = await deps.queueStore.transitionQueue(queueId, QUEUE_ACTION_TARGET_STATE[action], now);
  if (action === "cancel") await cancelUnstartedEntries(deps, queue.id, { actor, now });
  return await queueView(deps, queue);
}

/** How a stalled entry leaves its queue: passed over, or taken out. */
const TAKEN_OUT_REASONS = {
  skipped: "Skipped by a person",
  cancelled: "Removed from the queue by a person",
} as const satisfies Partial<Record<WorkQueueEntryState, string>>;

/**
 * Closes an entry whose work stalled (#BIT-456), also when it has started: its attempt is then closed as
 * failed first. The caller stops a live run before. Does nothing for an entry that is already closed.
 */
export async function takeOutStalledEntry(
  deps: WorkQueueServiceDeps,
  { queueId, entryId, to }: { queueId: string; entryId: string; to: keyof typeof TAKEN_OUT_REASONS },
  actor: WorkQueueActor,
): Promise<void> {
  const entry = (await deps.queueStore.listEntries(queueId)).find((candidate) => candidate.id === entryId);
  if (!entry) return;
  const now = clock(deps);
  const waitingReason = TAKEN_OUT_REASONS[to];
  if (entry.state === "running") await deps.queueStore.transitionEntry(entryId, { to: "failed", waitingReason, now });
  else if (entry.state !== "failed" && !UNSTARTED_ENTRY_STATES.has(entry.state)) return;
  const closed = await deps.queueStore.transitionEntry(entryId, { to, waitingReason, now });
  await detachFromQueueUmbrella(deps, closed, actor);
}

/** Skips an entry that has not started and returns its task to the backlog. */
export async function skipWorkQueueEntry(
  deps: WorkQueueServiceDeps,
  entryId: string,
  actor: WorkQueueActor,
): Promise<WorkQueueEntryView> {
  const skipped = await deps.queueStore.transitionEntry(entryId, {
    to: "skipped",
    waitingReason: TAKEN_OUT_REASONS.skipped,
    now: clock(deps),
  });
  await detachFromQueueUmbrella(deps, skipped, actor);
  const [view] = await decorateEntries(deps, [skipped]);
  return view ?? skipped;
}
