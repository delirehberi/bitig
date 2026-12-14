import { isActiveAgentRunState } from "../t3";
import type { Task } from "../types";
import { isAutoFlaggedMissingGitUmbrella } from "./clean-git";
import { IDLE, type Outlook, PENDING, SETTLED, type StallAssessor, WAITING } from "./outlook";
import { assessQueuedWork } from "./queued-outlook";
import { assessRun, isFinishedTask } from "./run-outlook";
import type { QueuedWork, StallIndex } from "./snapshot";

/** The queue entry that decides about the task: it has not started, or the task has no run in progress. */
function decidingEntry(index: StallIndex, task: Task): QueuedWork | undefined {
  const queued = index.queuedByTaskId.get(task.id);
  if (!queued) return undefined;
  const run = index.runByTaskId.get(task.id);
  if (run && isActiveAgentRunState(run.state)) return undefined;
  const isUnstarted = queued.entry.state === "waiting" || queued.entry.state === "ready";
  return isUnstarted || task.status !== "in_progress" || !run ? queued : undefined;
}

/** A task in the backlog moves only when the umbrella session above it starts it. */
function assessBacklogTask({ index, assessTask }: StallAssessor, task: Task): Outlook {
  const parent = task.parentId ? index.taskById.get(task.parentId) : undefined;
  const outlook = parent ? assessTask(parent) : IDLE;
  if (outlook.kind === "moving") return PENDING;
  return outlook.kind === "settled" ? IDLE : outlook;
}

function assess(assessor: StallAssessor, task: Task): Outlook {
  if (isFinishedTask(task)) return SETTLED;
  const { index } = assessor;
  const run = index.runByTaskId.get(task.id);
  const waitsOnHuman = Boolean(task.needsHuman) && !isAutoFlaggedMissingGitUmbrella(task, run);
  if (waitsOnHuman || task.pendingApproval) return WAITING;
  const queued = decidingEntry(index, task);
  if (queued) return assessor.assessQueued(queued);
  if (run && (task.status === "in_progress" || isActiveAgentRunState(run.state))) {
    return assessRun(assessor, task, run);
  }
  // Without a run, Bitig cannot see the work: a person, or an agent outside T3, is on the task.
  return task.status === "in_progress" ? WAITING : assessBacklogTask(assessor, task);
}

/** Whether the task's own run, rather than its queue entry, decides if it is stalled. */
export function isJudgedByRun(index: StallIndex, task: Task): boolean {
  return task.status === "in_progress" && index.runByTaskId.has(task.id) && !decidingEntry(index, task);
}

/** Judges each task once. A task reached again while it is being judged counts as pending. */
export function createStallAssessor(index: StallIndex): StallAssessor {
  const outlooks = new Map<string, Outlook>();
  const assessor: StallAssessor = {
    index,
    assessTask: (task) => {
      const known = outlooks.get(task.id);
      if (known) return known;
      outlooks.set(task.id, PENDING);
      const outlook = assess(assessor, task);
      outlooks.set(task.id, outlook);
      return outlook;
    },
    assessQueued: (work) => assessQueuedWork(assessor, work),
  };
  return assessor;
}
