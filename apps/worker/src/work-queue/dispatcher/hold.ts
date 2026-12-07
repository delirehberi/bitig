import type { Task, WorkQueueEntry } from "@bitig/core";
import type { T3ServiceDeps } from "../../t3/service";
import {
  FINISHED_TASKS,
  queueStore,
  TERMINAL_ENTRIES,
  workQueueContext,
  WorkQueueHeldError,
  type QueueLaunch,
  type WorkQueueContext,
  type WorkQueueDispatchDeps,
} from "./context";

async function locateLaunch(deps: WorkQueueDispatchDeps, taskId: string): Promise<QueueLaunch | undefined> {
  for (const queue of await queueStore(deps).listQueues()) {
    const entries = await queueStore(deps).listEntries(queue.id);
    const entry =
      entries.findLast((item) => item.taskId === taskId) ?? entries.find((item) => item.umbrellaTaskId === taskId);
    if (entry) return { queue, entry, umbrella: entry.umbrellaTaskId === taskId };
  }
  return undefined;
}

function queueHold({ queue, entry, umbrella }: QueueLaunch): string | undefined {
  if (queue.state !== "active") return `Queue is ${queue.state}`;
  if (!umbrella && TERMINAL_ENTRIES.has(entry.state)) return `Queue item is ${entry.state}; retry it explicitly`;
  return undefined;
}

function taskHold({ entry, umbrella }: QueueLaunch, task: Task): string | undefined {
  if (task.pendingApproval) return "Task approval was revoked";
  if (task.needsHuman) return `Waiting on you: ${task.needsHuman}`;
  if (task.status === "archived") return "Task was archived";
  if (task.status === "done") return "Task is already done";
  if (task.projectId !== entry.lane) return "Task moved to another project";
  if (!umbrella && (task.parentId ?? null) !== entry.umbrellaTaskId) return "Task was reparented";
  return undefined;
}

async function parentHold(deps: WorkQueueDispatchDeps, { entry, umbrella }: QueueLaunch): Promise<string | undefined> {
  if (!entry.umbrellaTaskId || umbrella) return undefined;
  const parent = await deps.t3.storage.getTask(entry.umbrellaTaskId);
  return parent?.needsHuman ? `Lane paused: ${parent.needsHuman}` : undefined;
}

async function dependencyHold(
  deps: WorkQueueDispatchDeps,
  dependencyId: string,
  { entry, entries }: { entry: WorkQueueEntry; entries: readonly WorkQueueEntry[] },
): Promise<string | undefined> {
  const dependency = await deps.t3.storage.getTask(dependencyId);
  if (!dependency || !FINISHED_TASKS.has(dependency.status)) return `Waiting on dependency ${dependencyId}`;
  // A retry adds a newer entry for the same task, so the latest one decides.
  const queuedDependency = entries.findLast((item) => item.taskId === dependencyId);
  if (queuedDependency?.state === "failed") return `Dependency ${dependencyId} failed`;
  if (!entry.umbrellaTaskId || queuedDependency?.umbrellaTaskId !== entry.umbrellaTaskId) return undefined;
  const child = await deps.t3.store.getAgentRunChild(entry.umbrellaTaskId, dependencyId);
  return child?.mergedAt ? undefined : `Waiting for dependency ${dependencyId} to be merged`;
}

async function hostHold(deps: WorkQueueDispatchDeps, projectId: string): Promise<string | undefined> {
  const mapping = await deps.t3.store.getProjectMapping(projectId);
  const connection = await deps.t3.store.getConnection(mapping?.hostId ?? undefined);
  return !mapping || !connection ? "Project has no connected T3 host" : undefined;
}

export async function holdReason(
  deps: WorkQueueDispatchDeps,
  launch: QueueLaunch,
  task: Task,
): Promise<string | undefined> {
  const early = queueHold(launch) ?? taskHold(launch, task) ?? (await parentHold(deps, launch));
  if (early) return early;
  const entries = await queueStore(deps).listEntries(launch.queue.id);
  for (const dependencyId of task.dependsOn ?? []) {
    const reason = await dependencyHold(deps, dependencyId, { entry: launch.entry, entries });
    if (reason) return reason;
  }
  return hostHold(deps, task.projectId);
}

/** Reused at both enqueue and delivery, including umbrella-driven child starts. */
export async function checkWorkQueueLaunch(
  deps: T3ServiceDeps,
  taskId: string,
): Promise<{ context: WorkQueueContext; launch: QueueLaunch } | undefined> {
  const context = await workQueueContext(deps);
  if (!context) return undefined;
  const dispatchDeps = { ...context, t3: deps };
  const launch = await locateLaunch(dispatchDeps, taskId);
  if (!launch) return undefined;
  const task = await deps.storage.getTask(taskId);
  if (!task) throw new WorkQueueHeldError("Task no longer exists");
  const reason = await holdReason(dispatchDeps, launch, task);
  if (reason) throw new WorkQueueHeldError(reason);
  return { context, launch };
}
