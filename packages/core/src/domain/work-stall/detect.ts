import { toTimestamp } from "../../runtime/ids";
import type { Task } from "../types";
import type { WorkQueueEntry } from "../work-queue";
import { createStallAssessor, isJudgedByRun } from "./assessor";
import { type StallAssessor, stalled, type StalledOutlook } from "./outlook";
import { indexSnapshot, type StallIndex, type StallQueue, unsettledEntries, type WorkStallSnapshot } from "./snapshot";
import type { DetectedWorkStall } from "./types";

const MINUTE_MS = 60_000;

type StallTarget = Omit<DetectedWorkStall, "code" | "reason" | "since">;

function toStall(target: StallTarget, { code, reason, since }: StalledOutlook): DetectedWorkStall {
  return { ...target, code, reason, since: toTimestamp(new Date(since)) };
}

function taskStall(assessor: StallAssessor, task: Task): DetectedWorkStall[] {
  const outlook = assessor.assessTask(task);
  if (outlook.kind !== "stalled") return [];
  const queued = assessor.index.queuedByTaskId.get(task.id);
  const target: StallTarget = {
    subject: "task",
    subjectId: task.id,
    taskId: task.id,
    queueId: queued?.queue.id ?? null,
    queueEntryId: queued?.entry.id ?? null,
  };
  return [toStall(target, outlook)];
}

/** Entries whose task is judged by its own run are reported on the task, not a second time here. */
function entryStalls(assessor: StallAssessor, { queue, entries }: StallQueue): DetectedWorkStall[] {
  const { index } = assessor;
  return unsettledEntries(entries).flatMap((entry) => {
    const task = index.taskById.get(entry.taskId);
    if (!task || isJudgedByRun(index, task)) return [];
    const outlook = assessor.assessQueued({ queue, entry });
    if (outlook.kind !== "stalled") return [];
    const target: StallTarget = {
      subject: "queue_entry",
      subjectId: entry.id,
      taskId: task.id,
      queueId: queue.id,
      queueEntryId: entry.id,
    };
    return [toStall(target, outlook)];
  });
}

/** A changed waiting reason is not progress, so an entry that has not started counts from its creation. */
function entryProgressAt(index: StallIndex, entry: WorkQueueEntry): number {
  if (entry.state === "waiting" || entry.state === "ready") return Date.parse(entry.createdAt);
  return entry.state === "running" ? runProgressAt(index, entry.taskId) : Date.parse(entry.updatedAt);
}

function runProgressAt({ runByTaskId }: StallIndex, taskId: string | null): number {
  const run = taskId ? runByTaskId.get(taskId) : undefined;
  if (!run) return 0;
  return Math.max(Date.parse(run.updatedAt), run.lastActivityAt ? Date.parse(run.lastActivityAt) : 0);
}

function lastQueueProgress(index: StallIndex, { queue, entries }: StallQueue): number {
  return Math.max(
    Date.parse(queue.updatedAt),
    ...entries.flatMap((entry) => [
      Date.parse(entry.createdAt),
      entryProgressAt(index, entry),
      runProgressAt(index, entry.umbrellaTaskId),
    ]),
  );
}

/** The first thing the queue says it is held by, for the reason text. */
function firstHold(index: StallIndex, entries: readonly WorkQueueEntry[]): string {
  const held = entries.find((entry) => entry.waitingReason);
  return held ? ` ${index.label(held.taskId)}: ${held.waitingReason ?? ""}` : "";
}

/** A queue is not stalled while any entry moves, or while every entry waits on a person or a known time. */
function idleQueue(assessor: StallAssessor, stallQueue: StallQueue): StalledOutlook | undefined {
  const { index } = assessor;
  const { now, queueIdleMs } = index.snapshot;
  const { queue } = stallQueue;
  const entries = unsettledEntries(stallQueue.entries);
  const outlooks = entries.map((entry) => assessor.assessQueued({ queue, entry }));
  if (outlooks.some(({ kind }) => kind === "moving") || outlooks.every(({ kind }) => kind === "waiting")) {
    return undefined;
  }
  const since = lastQueueProgress(index, stallQueue);
  if (now - since < queueIdleMs) return undefined;
  const minutes = String(Math.round(queueIdleMs / MINUTE_MS));
  const reason = `Nothing in this queue has moved for more than ${minutes} minutes.${firstHold(index, entries)}`;
  return stalled("queue_no_progress", since, reason);
}

function queueOutlook(assessor: StallAssessor, stallQueue: StallQueue): StalledOutlook | undefined {
  const { queue } = stallQueue;
  if (queue.state === "active") return idleQueue(assessor, stallQueue);
  if (!assessor.index.snapshot.signedOutQueueIds.has(queue.id)) return undefined;
  const reason = "The queue paused because the T3 sign-in expired. Reconnect the host in Settings, then restart it.";
  return stalled("host_sign_in_expired", Date.parse(queue.updatedAt), reason);
}

function queueStall(assessor: StallAssessor, stallQueue: StallQueue): DetectedWorkStall[] {
  const outlook = queueOutlook(assessor, stallQueue);
  if (!outlook) return [];
  const { id } = stallQueue.queue;
  return [toStall({ subject: "queue", subjectId: id, taskId: null, queueId: id, queueEntryId: null }, outlook)];
}

/** Finds every task, queue entry and queue that is stalled in `snapshot`, at most once each. */
export function detectWorkStalls(snapshot: WorkStallSnapshot): DetectedWorkStall[] {
  const index = indexSnapshot(snapshot);
  const assessor = createStallAssessor(index);
  const tasks = snapshot.tasks.filter((task) => isJudgedByRun(index, task));
  return [
    ...tasks.flatMap((task) => taskStall(assessor, task)),
    ...snapshot.queues.flatMap((queue) => entryStalls(assessor, queue)),
    ...snapshot.queues.flatMap((queue) => queueStall(assessor, queue)),
  ];
}
