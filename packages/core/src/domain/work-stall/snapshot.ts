import { taskCode } from "../ticket-codes";
import type { AgentRunChild } from "../run-profile";
import type { AgentRun } from "../t3";
import type { Project, Task } from "../types";
import { isRepresentativeWorkQueueEntry, type WorkQueue, type WorkQueueEntry } from "../work-queue";
import type { WorkStall } from "./types";

/** Everything stall detection looks at, read for one organisation at one moment. */
export interface WorkStallSnapshot {
  /** Epoch milliseconds. */
  readonly now: number;
  /** How long work may sit in a stalled condition before it counts, so automatic follow-ups get their turn. */
  readonly graceMs: number;
  /** How long a queue may go without progress. */
  readonly queueIdleMs: number;
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
  readonly runs: readonly AgentRun[];
  readonly runChildren: readonly AgentRunChild[];
  readonly queues: readonly StallQueue[];
  /** Stalls already stored as open. Their grace time is not counted again. */
  readonly openStalls: readonly WorkStall[];
  /** Projects mapped to a connected T3 host. */
  readonly hostedProjectIds: ReadonlySet<string>;
  /** Entries held for a known provider reset, or for a host slot that live runs occupy. */
  readonly heldEntryIds: ReadonlySet<string>;
  /** Queues Bitig paused because the T3 sign-in expired. */
  readonly signedOutQueueIds: ReadonlySet<string>;
}

export interface StallQueue {
  readonly queue: WorkQueue;
  readonly entries: readonly WorkQueueEntry[];
}

export interface QueuedWork {
  readonly queue: WorkQueue;
  readonly entry: WorkQueueEntry;
}

export interface StallIndex {
  readonly snapshot: WorkStallSnapshot;
  readonly taskById: ReadonlyMap<string, Task>;
  readonly runByTaskId: ReadonlyMap<string, AgentRun>;
  readonly childrenByParentId: ReadonlyMap<string, readonly Task[]>;
  readonly queuedByTaskId: ReadonlyMap<string, QueuedWork>;
  readonly mergedChildKeys: ReadonlySet<string>;
  readonly stalledTaskIds: ReadonlySet<string>;
  readonly label: (taskId: string) => string;
}

const SETTLED_ENTRY_STATES: ReadonlySet<WorkQueueEntry["state"]> = new Set<WorkQueueEntry["state"]>([
  "done",
  "skipped",
  "cancelled",
]);

/** The entries of a queue that still stand for unfinished work. */
export function unsettledEntries(entries: readonly WorkQueueEntry[]): WorkQueueEntry[] {
  return entries.filter(
    (entry) => !SETTLED_ENTRY_STATES.has(entry.state) && isRepresentativeWorkQueueEntry(entry, entries),
  );
}

export function childKey(parentTaskId: string, childTaskId: string): string {
  return `${parentTaskId}\n${childTaskId}`;
}

function indexQueuedWork(queues: readonly StallQueue[]): Map<string, QueuedWork> {
  const queued = queues.flatMap(({ queue, entries }) => unsettledEntries(entries).map((entry) => ({ queue, entry })));
  // Only one entry per task can be active. A failed attempt in another queue must not hide it.
  const failedFirst = queued.toSorted(
    (a, b) => Number(b.entry.state === "failed") - Number(a.entry.state === "failed"),
  );
  return new Map(failedFirst.map((work) => [work.entry.taskId, work]));
}

function indexChildren(
  snapshot: WorkStallSnapshot,
  taskById: ReadonlyMap<string, Task>,
): ReadonlyMap<string, readonly Task[]> {
  const childIds = new Map<string, Set<string>>();
  const add = (parentId: string | undefined, childId: string) => {
    if (parentId === undefined) return;
    childIds.set(parentId, (childIds.get(parentId) ?? new Set()).add(childId));
  };
  for (const task of snapshot.tasks) add(task.parentId, task.id);
  for (const row of snapshot.runChildren) add(row.parentTaskId, row.childTaskId);
  return new Map(
    [...childIds].map(([parentId, ids]) => [parentId, [...ids].flatMap((id) => taskById.get(id) ?? [])] as const),
  );
}

export function indexSnapshot(snapshot: WorkStallSnapshot): StallIndex {
  const taskById = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const projectById = new Map(snapshot.projects.map((project) => [project.id, project]));
  return {
    snapshot,
    taskById,
    runByTaskId: new Map(snapshot.runs.map((run) => [run.taskId, run])),
    childrenByParentId: indexChildren(snapshot, taskById),
    queuedByTaskId: indexQueuedWork(snapshot.queues),
    mergedChildKeys: new Set(
      snapshot.runChildren.filter((row) => row.mergedAt).map((row) => childKey(row.parentTaskId, row.childTaskId)),
    ),
    stalledTaskIds: new Set(snapshot.openStalls.flatMap((stall) => stall.taskId ?? [])),
    label: (taskId) => {
      const task = taskById.get(taskId);
      return (task && (taskCode(task, projectById.get(task.projectId)) ?? `"${task.title}"`)) ?? taskId;
    },
  };
}
