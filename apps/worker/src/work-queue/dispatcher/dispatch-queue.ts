import {
  representativeWorkQueueEntries,
  type AgentRun,
  type Task,
  type WorkQueue,
  type WorkQueueEntry,
} from "@bitig/core";
import { cancelQueue } from "./cancel";
import {
  FINISHED_TASKS,
  isFailedQueuedLaunch,
  now,
  ownsRun,
  queueStore,
  RESERVED_PREFIX,
  TERMINAL_ENTRIES,
  type WorkQueueDispatchDeps,
} from "./context";
import { updateEntry } from "./entries";
import { holdReason } from "./hold";
import { launchQueueEntry } from "./launch";
import { pauseForExpiredSignIn } from "./pause";
import { reconcileEntry } from "./reconcile";
import { startIdleUmbrellaChildren } from "./umbrella";

interface Dispatch {
  readonly queue: WorkQueue;
  readonly startedUmbrellas: Set<string>;
}

/** Why the entry can never run now: its task is gone, finished or moved. */
function skipReason(task: Task | null, entry: WorkQueueEntry): string | undefined {
  if (!task) return "Task no longer exists";
  if (FINISHED_TASKS.has(task.status)) return `Task is ${task.status}`;
  if (task.projectId !== entry.lane) return "Task moved to another project";
  return (task.parentId ?? null) !== entry.umbrellaTaskId ? "Task was reparented" : undefined;
}

async function skipEntry(deps: WorkQueueDispatchDeps, entry: WorkQueueEntry, reason: string): Promise<void> {
  if (entry.state === "running") return;
  const run = await deps.t3.store.getAgentRunByTaskId(entry.taskId);
  if (ownsRun(entry, run) && (run.threadId.startsWith("queued:") || run.threadId.startsWith(RESERVED_PREFIX))) {
    await deps.t3.store.requests.cancel(entry.taskId, now(deps));
  }
  await updateEntry(deps, entry, "skipped", reason);
}

/** A live or finished run that belongs to this attempt, so nothing needs launching. */
function hasOwnLaunch(entry: WorkQueueEntry, run: AgentRun | undefined): run is AgentRun {
  return ownsRun(entry, run) && !run.threadId.startsWith(RESERVED_PREFIX) && !isFailedQueuedLaunch(run);
}

/** Launches the entry's target unless it already has a run of this queue attempt. */
async function startTarget(
  deps: WorkQueueDispatchDeps,
  { queue, startedUmbrellas }: Dispatch,
  { entry, hostId }: { entry: WorkQueueEntry; hostId: string | undefined },
): Promise<"continue" | "paused"> {
  const targetId = entry.umbrellaTaskId ?? entry.taskId;
  if (entry.umbrellaTaskId && startedUmbrellas.has(targetId)) return "continue";
  const run = await deps.t3.store.getAgentRunByTaskId(targetId);
  if (hasOwnLaunch(entry, run)) {
    // The umbrella session starts its own children, but when its start was held (host cap) its
    // turn ended with nothing running, so nothing would ever wake it. Start the batch for it.
    if (entry.umbrellaTaskId && entry.state !== "running" && run.state === "finished") {
      startedUmbrellas.add(targetId);
      await startIdleUmbrellaChildren(deps, queue, entry.umbrellaTaskId);
    }
    return "continue";
  }
  if (entry.state === "running") return "continue";
  return launchQueueEntry(deps, { queue, entry, targetId, hostId, startedUmbrellas });
}

/** The project's host, and whether its sign-in has expired. */
async function entryHost(deps: WorkQueueDispatchDeps, projectId: string) {
  const mapping = await deps.t3.store.getProjectMapping(projectId);
  const connection = await deps.t3.store.getConnection(mapping?.hostId ?? undefined);
  return { hostId: connection?.id, expired: Boolean(connection && connection.expiresAt <= now(deps)) };
}

async function dispatchEntry(
  deps: WorkQueueDispatchDeps,
  dispatch: Dispatch,
  entry: WorkQueueEntry,
): Promise<"continue" | "paused"> {
  const task = await deps.t3.storage.getTask(entry.taskId);
  const skip = skipReason(task, entry);
  if (!task || skip) {
    if (skip) await skipEntry(deps, entry, skip);
    return "continue";
  }
  const { hostId, expired } = await entryHost(deps, entry.lane);
  if (expired) {
    await pauseForExpiredSignIn(deps, dispatch.queue, { entry });
    return "paused";
  }
  const reason = await holdReason(deps, { queue: dispatch.queue, entry, umbrella: false }, task);
  if (reason) {
    await updateEntry(deps, entry, entry.state === "ready" ? "waiting" : entry.state, reason);
    return "continue";
  }
  return startTarget(deps, dispatch, { entry, hostId });
}

async function completeQueueWhenSettled(deps: WorkQueueDispatchDeps, queueId: string): Promise<void> {
  const current = await queueStore(deps).listEntries(queueId);
  const standing = representativeWorkQueueEntries(current);
  if (!standing.length || !standing.every((entry) => ["done", "skipped", "cancelled"].includes(entry.state))) return;
  const done = await queueStore(deps).transitionQueue(queueId, "done", now(deps));
  await deps.t3.publishRealtime?.({ type: "work_queue.updated", queue: done });
}

export async function dispatchQueue(deps: WorkQueueDispatchDeps, queue: WorkQueue): Promise<void> {
  const snapshot = await queueStore(deps).listEntries(queue.id);
  if (queue.state === "cancelled") return cancelQueue(deps, queue, snapshot);
  const entries = await Promise.all(snapshot.map((entry) => reconcileEntry(deps, entry, snapshot)));
  if (queue.state !== "active") return;
  const dispatch: Dispatch = { queue, startedUmbrellas: new Set<string>() };
  for (const entry of entries) {
    if (TERMINAL_ENTRIES.has(entry.state) || entry.state === "merged") continue;
    if ((await dispatchEntry(deps, dispatch, entry)) === "paused") return;
  }
  await completeQueueWhenSettled(deps, queue.id);
}
