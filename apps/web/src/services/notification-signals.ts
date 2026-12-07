import {
  describeRunMilestone,
  runMilestoneKey,
  type AgentRun,
  type AgentRunState,
  type RunMilestone,
  type Task,
} from "@bitig/core";
import type { NotificationTrigger } from "./notifications";

type AttentionRunState = Extract<AgentRunState, "waiting_for_approval" | "finished" | "failed" | "stopped">;

const RUN_REASONS: Readonly<Record<AttentionRunState, string>> = {
  waiting_for_approval: "Agent is waiting for your approval",
  finished: "Agent run finished",
  failed: "Agent run failed",
  stopped: "Agent run stopped",
};

function isAttentionRunState(state: AgentRunState): state is AttentionRunState {
  return Object.hasOwn(RUN_REASONS, state);
}

const TAG_PREFIX = "bitig";
const TASK_COMPLETED_REASON = "Task completed";
const AWAITING_APPROVAL_REASON = "Task is awaiting your approval";
const NEW_FEEDBACK_REASON = "New feedback is awaiting your review";
const NEEDS_HUMAN_REASON = "Needs your input";
const BATCH_FINISHED_REASON = "Child batch finished";

export interface Signal {
  readonly tag: string;
  readonly trigger: NotificationTrigger;
  readonly reason: string;
}

export function taskSignals(task: Task): Signal[] {
  const prefix = `${TAG_PREFIX}:task:${task.id}`;
  const signals: Signal[] = [];
  if (task.status === "done") {
    signals.push({ tag: `${prefix}:done`, trigger: "taskCompleted", reason: TASK_COMPLETED_REASON });
  }
  if (task.needsHuman !== undefined && task.needsHuman.trim() !== "") {
    // Keyed without the text: rewording an open request is not a new event.
    signals.push({
      tag: `${prefix}:needs-human`,
      trigger: "needsHuman",
      reason: `${NEEDS_HUMAN_REASON}: ${task.needsHuman}`,
    });
  }
  if (task.pendingApproval === true) {
    signals.push({ tag: `${prefix}:approval`, trigger: "awaitingApproval", reason: AWAITING_APPROVAL_REASON });
  }
  return signals;
}

export function runSignals(run: AgentRun): Signal[] {
  if (!isAttentionRunState(run.state)) return [];
  return [{ tag: `${TAG_PREFIX}:run:${run.id}:${run.state}`, trigger: "agentRun", reason: RUN_REASONS[run.state] }];
}

export function batchFinishedSignal(parentTaskId: string): Signal {
  return {
    tag: `${TAG_PREFIX}:batch:${parentTaskId}:finished`,
    trigger: "agentRun",
    reason: BATCH_FINISHED_REASON,
  };
}

function milestoneTag(milestone: RunMilestone): string {
  const { detail } = milestone;
  if (detail.kind === "run_summary") {
    // Share the tag with `agent_run.updated` so ending a run never notifies twice.
    return `${TAG_PREFIX}:run:${milestone.runId}:${detail.state}`;
  }
  const base = `${TAG_PREFIX}:milestone:${milestone.runId}:${runMilestoneKey(detail)}`;
  switch (detail.kind) {
    case "blocked":
      return detail.approval?.decision ? `${base}:${detail.approval.decision.outcome}` : base;
    case "checkpoint":
      return `${base}:${String(detail.stepIndex)}:${detail.status}`;
    case "checks_result":
      return `${base}:${detail.status}:${milestone.updatedAt}`;
    case "plan_changed":
      return `${base}:${milestone.updatedAt}`;
    default:
      return base;
  }
}

export function milestoneSignal(milestone: RunMilestone): Signal {
  const copy = describeRunMilestone(milestone.detail);
  const reason = copy.body ? `${copy.titleSuffix}: ${copy.body}` : copy.titleSuffix;
  return {
    tag: milestoneTag(milestone),
    trigger: "agentRun",
    reason,
  };
}

/** The "new feedback" variant of the approval signal: same tag and trigger, so it is announced once. */
export function feedbackVariant(signal: Signal): Signal {
  return { tag: signal.tag, trigger: signal.trigger, reason: NEW_FEEDBACK_REASON };
}
