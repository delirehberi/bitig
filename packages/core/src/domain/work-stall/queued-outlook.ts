import { isActiveAgentRunState } from "../t3";
import type { Task } from "../types";
import type { WorkQueueEntry } from "../work-queue";
import { isAutoFlaggedMissingGitUmbrella } from "./clean-git";
import {
  firstOfKind,
  type Outlook,
  PENDING,
  SETTLED,
  type StallAssessor,
  stalled,
  stalledAfterGrace,
  WAITING,
} from "./outlook";
import { assessRun, isFinishedTask } from "./run-outlook";
import { childKey, type QueuedWork, type StallIndex } from "./snapshot";

/** What the umbrella session that owns the entry does. Its own stall is reported on the umbrella task. */
function assessUmbrellaOf({ index, assessTask }: StallAssessor, entry: WorkQueueEntry): Outlook {
  const umbrella = entry.umbrellaTaskId ? index.taskById.get(entry.umbrellaTaskId) : undefined;
  const outlook = umbrella ? assessTask(umbrella) : PENDING;
  return outlook.kind === "moving" || outlook.kind === "waiting" ? outlook : PENDING;
}

/** A finished dependency under the same queue umbrella still has to be merged by that umbrella's session. */
function assessFinishedDependency(assessor: StallAssessor, entry: WorkQueueEntry, dependencyId: string): Outlook {
  const { index } = assessor;
  const { umbrellaTaskId } = entry;
  const dependency = index.taskById.get(dependencyId);
  if (!umbrellaTaskId || dependency?.parentId !== umbrellaTaskId) return SETTLED;
  if (index.mergedChildKeys.has(childKey(umbrellaTaskId, dependencyId))) return SETTLED;
  const umbrellaOutlook = assessUmbrellaOf(assessor, entry);
  const umbrellaRun = index.runByTaskId.get(umbrellaTaskId);
  if (umbrellaOutlook.kind !== "pending" || !umbrellaRun || isActiveAgentRunState(umbrellaRun.state)) {
    return umbrellaOutlook;
  }
  const reason = `${index.label(entry.taskId)} waits for ${index.label(dependencyId)} to be merged, but the run of the umbrella ${index.label(umbrellaTaskId)} has ended.`;
  return stalledAfterGrace(
    assessor,
    entry.taskId,
    stalled("dependency_unmerged", Date.parse(umbrellaRun.updatedAt), reason),
  );
}

function assessDependency(assessor: StallAssessor, entry: WorkQueueEntry, dependencyId: string): Outlook {
  const { index } = assessor;
  const dependency = index.taskById.get(dependencyId);
  const outlook: Outlook = dependency ? assessor.assessTask(dependency) : { kind: "idle" };
  if (outlook.kind === "settled") return assessFinishedDependency(assessor, entry, dependencyId);
  const waiter = `${index.label(entry.taskId)} waits on ${index.label(dependencyId)}`;
  if (outlook.kind === "stalled") {
    return stalled("dependency_stalled", outlook.since, `${waiter}, which is stalled: ${outlook.reason}`);
  }
  if (outlook.kind !== "idle") return outlook;
  const since = Math.max(Date.parse(entry.createdAt), Date.parse(dependency?.updatedAt ?? entry.createdAt));
  const reason = `${waiter}, but nothing is working on it or set to start it.`;
  return stalledAfterGrace(assessor, entry.taskId, stalled("dependency_not_started", since, reason));
}

function umbrellaWaitsOnHuman(index: StallIndex, umbrellaTaskId: string | null): boolean {
  const umbrella = umbrellaTaskId ? index.taskById.get(umbrellaTaskId) : undefined;
  if (!umbrella?.needsHuman) return false;
  return !isAutoFlaggedMissingGitUmbrella(umbrella, index.runByTaskId.get(umbrella.id));
}

/** What an entry that has not started waits on, in the order the dispatcher checks it. */
function assessUnstarted(assessor: StallAssessor, entry: WorkQueueEntry, task: Task): Outlook {
  const { snapshot, label } = assessor.index;
  if (umbrellaWaitsOnHuman(assessor.index, entry.umbrellaTaskId)) return WAITING;
  const dependencies = (task.dependsOn ?? []).map((id) => assessDependency(assessor, entry, id));
  const held = firstOfKind(dependencies, ["stalled", "moving", "waiting", "pending"]);
  if (held) return held;
  if (!snapshot.hostedProjectIds.has(task.projectId)) {
    const reason = `${label(task.id)} cannot start because its project has no connected T3 host.`;
    return stalledAfterGrace(assessor, task.id, stalled("host_not_connected", Date.parse(entry.createdAt), reason));
  }
  return snapshot.heldEntryIds.has(entry.id) ? WAITING : assessUmbrellaOf(assessor, entry);
}

/** Nothing retries a failed entry by itself. */
function assessFailed({ index }: StallAssessor, entry: WorkQueueEntry, task: Task): Outlook {
  const detail = entry.waitingReason ?? "It waits to be retried or skipped.";
  const reason = `${index.label(task.id)} failed in the queue. ${detail}`;
  return stalled("queue_entry_failed", Date.parse(entry.updatedAt), reason);
}

function assessActiveEntry(assessor: StallAssessor, entry: WorkQueueEntry, task: Task): Outlook {
  const run = assessor.index.runByTaskId.get(task.id);
  if (run && (entry.state === "running" || isActiveAgentRunState(run.state))) return assessRun(assessor, task, run);
  if (entry.state === "failed") return assessFailed(assessor, entry, task);
  if (entry.state === "running") return PENDING;
  return entry.state === "merged" ? assessUmbrellaOf(assessor, entry) : assessUnstarted(assessor, entry, task);
}

/** Whether a queue entry can move on. The dispatcher settles entries whose task is gone or finished. */
export function assessQueuedWork(assessor: StallAssessor, { queue, entry }: QueuedWork): Outlook {
  if (queue.state === "paused") return WAITING;
  const task = assessor.index.taskById.get(entry.taskId);
  if (queue.state !== "active" || !task) return PENDING;
  if (isFinishedTask(task)) return assessUmbrellaOf(assessor, entry);
  if (task.needsHuman || task.pendingApproval) return WAITING;
  return assessActiveEntry(assessor, entry, task);
}
