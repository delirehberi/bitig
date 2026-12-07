import { NotFoundError, type Task, type WorkQueueEntry, type WorkQueueEntryState } from "@bitig/core";
import { assertHierarchyMutationAllowed, resolveTaskLaunchRunSelection } from "../../t3/service";
import { actorOptions, clock, customIssue, newId } from "./common";
import { decorateEntries } from "./entry-views";
import type { WorkQueueActor, WorkQueueEntryView, WorkQueueServiceDeps } from "./types";

/** Terminal entry states a person can retry. */
const RETRYABLE_ENTRY_STATES: ReadonlySet<WorkQueueEntryState> = new Set(["failed", "skipped", "cancelled"]);

interface LocatedEntry {
  readonly entry: WorkQueueEntry;
  readonly siblings: readonly WorkQueueEntry[];
}

/** Finds an entry in the organisation's open queues; a closed queue cannot take a retry. */
async function findEntryInOpenQueues(deps: WorkQueueServiceDeps, entryId: string): Promise<LocatedEntry | undefined> {
  const queues = await deps.queueStore.listQueues({ openOnly: true });
  for (const queue of queues) {
    const siblings = await deps.queueStore.listEntries(queue.id);
    const entry = siblings.find((candidate) => candidate.id === entryId);
    if (entry) return { entry, siblings };
  }
  return undefined;
}

export interface RetryWorkQueueEntryInput {
  /** Run the retry on this level instead of the task's current one (never chosen automatically). */
  readonly level?: string | undefined;
}

/** The open-queue entry and its task, when the entry can be retried. */
async function retryableEntry(deps: WorkQueueServiceDeps, entryId: string) {
  const located = await findEntryInOpenQueues(deps, entryId);
  if (!located) throw new NotFoundError("work_queue_entry", entryId);
  const { entry, siblings } = located;
  if (!RETRYABLE_ENTRY_STATES.has(entry.state)) {
    throw customIssue("workQueueEntry", "state", `Cannot retry a ${entry.state} entry.`);
  }
  const task = await deps.t3.storage.getTask(entry.taskId);
  if (!task) throw new NotFoundError("task", entry.taskId);
  return { entry, siblings, task };
}

async function assertLevelExists(
  deps: WorkQueueServiceDeps,
  level: string | undefined,
  { hostId, now }: { hostId: string | null | undefined; now: number },
): Promise<void> {
  if (level === undefined) return;
  const levels = await deps.t3.store.listRunLevels({ ...(hostId ? { hostId } : {}), now });
  if (!levels.some((candidate) => candidate.key === level)) {
    throw customIssue("workQueueEntry", "level", `Run level "${level}" does not exist in this organisation.`);
  }
}

function assertSameParent(entry: WorkQueueEntry, task: Task): void {
  if (entry.umbrellaTaskId === null || task.parentId === undefined || task.parentId === entry.umbrellaTaskId) return;
  throw customIssue(
    "workQueueEntry",
    "taskId",
    "The task was moved under another parent and cannot rejoin this queue.",
  );
}

/** Runs `work` with the task back under its queue umbrella, detaching it again if the work fails. */
async function withUmbrellaParent<T>(
  deps: WorkQueueServiceDeps,
  { entry, task, actor }: { entry: WorkQueueEntry; task: Task; actor: WorkQueueActor },
  work: () => Promise<T>,
): Promise<T> {
  // A skipped or cancelled task was detached; put it back under its queue umbrella.
  if (entry.umbrellaTaskId === null || task.parentId !== undefined) return work();
  const { storage } = deps.t3;
  await assertHierarchyMutationAllowed(deps.t3, { action: "reparent", taskId: task.id });
  await storage.updateTask(task.id, { parentId: entry.umbrellaTaskId }, actorOptions(actor));
  try {
    return await work();
  } catch (error: unknown) {
    try {
      await storage.updateTask(task.id, { parentId: null }, actorOptions(actor));
    } catch (detachError: unknown) {
      console.error("detaching a task after a failed work queue retry", { taskId: task.id, error: detachError });
    }
    throw error;
  }
}

/**
 * Retries a failed, skipped or cancelled entry by adding a fresh entry for the
 * same task at the end of its queue. Terminal entries are never reopened, so
 * the history of the earlier attempt stays.
 */
export async function retryWorkQueueEntry(
  deps: WorkQueueServiceDeps,
  entryId: string,
  input: RetryWorkQueueEntryInput,
  actor: WorkQueueActor,
): Promise<WorkQueueEntryView> {
  const { entry, siblings, task } = await retryableEntry(deps, entryId);
  const now = clock(deps);
  const mapping = await deps.t3.store.getProjectMapping(task.projectId);
  await assertLevelExists(deps, input.level, { hostId: mapping?.hostId, now });
  assertSameParent(entry, task);

  const resolved = await resolveTaskLaunchRunSelection(deps.t3, {
    taskId: task.id,
    projectId: task.projectId,
    hostId: mapping?.hostId ?? undefined,
    level: input.level,
    now,
  });
  const position = siblings.reduce((highest, sibling) => Math.max(highest, sibling.position), -1) + 1;
  const retried = await withUmbrellaParent(deps, { entry, task, actor }, () =>
    deps.queueStore.addEntry({
      id: newId(deps),
      queueId: entry.queueId,
      taskId: task.id,
      position,
      lane: entry.lane,
      resolvedSelection: resolved.selection ?? entry.resolvedSelection,
      umbrellaTaskId: entry.umbrellaTaskId,
      now,
    }),
  );
  const [view] = await decorateEntries(deps, [retried]);
  return view ?? retried;
}
