import { isRunSilent } from "../run-stuck";
import { type AgentRun, type AgentRunState, isActiveAgentRunState } from "../t3";
import type { Task } from "../types";
import { missingCleanGitFields } from "./clean-git";
import {
  firstOfKind,
  MOVING,
  type Outlook,
  PENDING,
  type StallAssessor,
  stalled,
  stalledAfterGrace,
  WAITING,
} from "./outlook";
import type { WorkStallCode } from "./types";

type RunAssessor = (assessor: StallAssessor, task: Task, run: AgentRun) => Outlook;

const ENDED_VERBS: Partial<Record<AgentRunState, string>> = { failed: "failed", stopped: "was stopped" };

export function isFinishedTask(task: Pick<Task, "status">): boolean {
  return task.status === "done" || task.status === "archived";
}

function unfinishedChildren({ index }: StallAssessor, umbrella: Task): readonly Task[] {
  return (index.childrenByParentId.get(umbrella.id) ?? []).filter((child) => !isFinishedTask(child));
}

function hasActiveRun({ index }: StallAssessor, task: Task): boolean {
  const run = index.runByTaskId.get(task.id);
  return run !== undefined && isActiveAgentRunState(run.state);
}

/**
 * What the umbrella's children that run, or that wait on a person, are doing. Idle children say nothing. A
 * stalled child run is reported on the child, so the umbrella that waits for it is only pending.
 */
function assessChildren(assessor: StallAssessor, children: readonly Task[]): Outlook | undefined {
  const engaged = children.filter(
    (child) => hasActiveRun(assessor, child) || Boolean(child.needsHuman) || child.pendingApproval === true,
  );
  const outlook = firstOfKind(engaged.map(assessor.assessTask), ["moving", "waiting", "pending", "stalled"]);
  return outlook?.kind === "stalled" ? PENDING : outlook;
}

/** The dispatcher starts queued children of an idle umbrella itself. */
function hasDispatchableChild({ index }: StallAssessor, children: readonly Task[]): boolean {
  return children.some((child) => {
    const queued = index.queuedByTaskId.get(child.id);
    return queued?.queue.state === "active" && (queued.entry.state === "waiting" || queued.entry.state === "ready");
  });
}

/** An end reason is quoted when it explains a failure, not when it is only the agent's last reply. */
function endReasonSentence({ endReason, state }: AgentRun): string {
  if (!endReason || (endReason.category === "other" && state !== "failed")) return "";
  return ` Last message: ${endReason.text}`;
}

/** A launch that failed leaves no thread to read, so only the queue entry knows why. */
function failedEntrySentence({ index }: StallAssessor, task: Task): string {
  const entry = index.queuedByTaskId.get(task.id)?.entry;
  return entry?.state === "failed" && entry.waitingReason ? ` Queue: ${entry.waitingReason}.` : "";
}

/** The session of the umbrella above a child is told when the child ends, so while it runs it can act on that. */
function isHandledByParent({ index, assessTask }: StallAssessor, task: Task): boolean {
  const parent = task.parentId ? index.taskById.get(task.parentId) : undefined;
  return parent !== undefined && assessTask(parent).kind === "moving";
}

/** An idle umbrella whose waiting children have no clean commit to branch from. Only its own session can report one. */
function assessMissingGit(assessor: StallAssessor, umbrella: Task, run: AgentRun): Outlook | undefined {
  const missing = missingCleanGitFields(run);
  if (missing.length === 0) return undefined;
  const reason = `${assessor.index.label(umbrella.id)} finished its turn with children still waiting, but without clean Git metadata (${missing.join(", ")}), so no child can start.`;
  return stalledAfterGrace(assessor, umbrella.id, stalled("umbrella_missing_git", Date.parse(run.updatedAt), reason));
}

/** Failover has already declined a failed run, so nothing automatic follows. A finished turn may still be nudged. */
function runEnded(assessor: StallAssessor, task: Task, run: AgentRun): Outlook {
  const verb = ENDED_VERBS[run.state] ?? "ended";
  const cause = endReasonSentence(run) || failedEntrySentence(assessor, task);
  const reason = `The run of ${assessor.index.label(task.id)} ${verb}, but the task is still in progress and nothing is working on it.${cause}`;
  const outlook = stalled("run_ended", Date.parse(run.updatedAt), reason);
  return run.state === "failed" ? outlook : stalledAfterGrace(assessor, task.id, outlook);
}

function assessEndedRun(assessor: StallAssessor, task: Task, run: AgentRun): Outlook {
  const children = unfinishedChildren(assessor, task);
  const childOutlook = assessChildren(assessor, children);
  if (childOutlook?.kind === "moving") return childOutlook;
  const isIdleUmbrella = run.state === "finished" && children.some((child) => !hasActiveRun(assessor, child));
  const blocked = isIdleUmbrella ? assessMissingGit(assessor, task, run) : undefined;
  const engaged = blocked ?? childOutlook;
  if (engaged) return engaged;
  const isFollowedUp =
    isHandledByParent(assessor, task) || (isIdleUmbrella && hasDispatchableChild(assessor, children));
  return isFollowedUp ? PENDING : runEnded(assessor, task, run);
}

function assessWorkingRun({ index }: StallAssessor, task: Task, run: AgentRun): Outlook {
  if (!isRunSilent(run)) return MOVING;
  const since = Date.parse(run.lastActivityAt ?? run.silentSince ?? run.updatedAt);
  return stalled("run_silent", since, `The agent on ${index.label(task.id)} went silent.${endReasonSentence(run)}`);
}

function assessWaitingUmbrella(assessor: StallAssessor, task: Task, run: AgentRun): Outlook {
  const childOutlook = assessChildren(assessor, unfinishedChildren(assessor, task));
  if (childOutlook) return childOutlook;
  const reason = `${assessor.index.label(task.id)} waits on child sessions, but none of them is running.${endReasonSentence(run)}`;
  return stalledAfterGrace(assessor, task.id, stalled("umbrella_children_idle", Date.parse(run.updatedAt), reason));
}

/** A limit with a retry time is a known wait, until the retry is overdue by the grace time. */
function assessLimitedRun(assessor: StallAssessor, task: Task, run: AgentRun): Outlook {
  const label = assessor.index.label(task.id);
  const code: WorkStallCode = "limit_without_retry";
  if (run.resumeAt === undefined) {
    const reason = `A provider limit paused ${label}, and no retry is scheduled.${endReasonSentence(run)}`;
    return stalledAfterGrace(assessor, task.id, stalled(code, Date.parse(run.updatedAt), reason));
  }
  const resumeAt = Date.parse(run.resumeAt);
  if (assessor.index.snapshot.now < resumeAt) return WAITING;
  const reason = `A provider limit paused ${label}, and its scheduled retry did not happen.${endReasonSentence(run)}`;
  return stalledAfterGrace(assessor, task.id, stalled(code, resumeAt, reason));
}

function assessOfflineRun(assessor: StallAssessor, task: Task, run: AgentRun): Outlook {
  const reason = `Bitig cannot reach the T3 host that runs ${assessor.index.label(task.id)}.`;
  return stalledAfterGrace(assessor, task.id, stalled("host_offline", Date.parse(run.updatedAt), reason));
}

const RUN_ASSESSORS: Readonly<Record<AgentRunState, RunAssessor>> = {
  queued: () => PENDING,
  working: assessWorkingRun,
  waiting_for_approval: () => WAITING,
  waiting_subagent: assessWaitingUmbrella,
  limited: assessLimitedRun,
  finished: assessEndedRun,
  failed: assessEndedRun,
  stopped: assessEndedRun,
  offline: assessOfflineRun,
};

/** Whether an unfinished task can move on, judged by its run. A run a person paused waits on that person. */
export function assessRun(assessor: StallAssessor, task: Task, run: AgentRun): Outlook {
  return run.pauseRequested ? WAITING : RUN_ASSESSORS[run.state](assessor, task, run);
}
