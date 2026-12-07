import { type AgentRun, type WorkQueue, type WorkQueueEntry } from "@bitig/core";
import { stopTaskT3Run } from "../../t3/service";
import {
  activeRun,
  now,
  ownsRun,
  queueStore,
  RESERVED_PREFIX,
  TERMINAL_ENTRIES,
  type WorkQueueDispatchDeps,
} from "./context";
import { updateEntry } from "./entries";

/** Whether another queue has since taken the task over. */
async function ownedElsewhere(deps: WorkQueueDispatchDeps, queue: WorkQueue, taskId: string): Promise<boolean> {
  const currentEntry = await queueStore(deps).findActiveEntryForTask(taskId);
  return Boolean(currentEntry && currentEntry.queueId !== queue.id);
}

/** An active run started while the queue was live. */
function startedByQueue(run: AgentRun, queue: WorkQueue): boolean {
  const startedAt = Date.parse(run.startedAt);
  return startedAt >= Date.parse(queue.createdAt) && startedAt <= Date.parse(queue.updatedAt) && activeRun(run);
}

async function stopRun(deps: WorkQueueDispatchDeps, queue: WorkQueue, taskId: string): Promise<void> {
  const run = await deps.t3.store.getAgentRunByTaskId(taskId);
  if (await ownedElsewhere(deps, queue, taskId)) return;
  if (!run || !startedByQueue(run, queue)) return;
  if (run.threadId.startsWith(RESERVED_PREFIX)) {
    await deps.t3.store.updateAgentRunState(taskId, { state: "stopped", now: now(deps) });
  } else {
    await stopTaskT3Run(deps.t3, taskId);
  }
}

function closeEntry(deps: WorkQueueDispatchDeps, entry: WorkQueueEntry): Promise<WorkQueueEntry> {
  if (entry.state === "merged") return updateEntry(deps, entry, "done");
  if (TERMINAL_ENTRIES.has(entry.state)) return Promise.resolve(entry);
  return updateEntry(deps, entry, "cancelled", "Queue cancelled");
}

async function cancelEntry(deps: WorkQueueDispatchDeps, queue: WorkQueue, original: WorkQueueEntry): Promise<void> {
  if (await ownedElsewhere(deps, queue, original.taskId)) return;
  const run = await deps.t3.store.getAgentRunByTaskId(original.taskId);
  const neverStarted =
    !ownsRun(original, run) || run.threadId.startsWith("queued:") || run.threadId.startsWith(RESERVED_PREFIX);
  const entry = await closeEntry(deps, original);
  if (!neverStarted || !entry.umbrellaTaskId) return;
  const task = await deps.t3.storage.getTask(entry.taskId);
  if (task?.parentId === entry.umbrellaTaskId) {
    await deps.t3.storage.updateTask(task.id, { parentId: null }, { actor: "work-queue" });
  }
}

export async function cancelQueue(
  deps: WorkQueueDispatchDeps,
  queue: WorkQueue,
  entries: WorkQueueEntry[],
): Promise<void> {
  // Stop parents first so stopping children cannot resume a cancelled umbrella.
  const taskIds = [
    ...new Set(entries.flatMap((entry) => (entry.umbrellaTaskId ? [entry.umbrellaTaskId] : []))),
    ...entries.map((entry) => entry.taskId),
  ];
  for (const taskId of taskIds) {
    await stopRun(deps, queue, taskId);
  }
  for (const entry of entries) {
    await cancelEntry(deps, queue, entry);
  }
}
