/**
 * Per-task notification levels for run events (#BIT-290).
 *
 * Controls notification delivery (browser/in-app/push/email) only — never alters
 * what milestones or events are recorded in a task's timeline.
 */
import { DEFAULT_RUN_NOTIFICATION_LEVEL, RUN_NOTIFICATION_LEVELS } from "./constants";
import type { RunMilestoneDetail } from "./run-milestone";
import type { AgentRunState } from "./t3";
import type { RunNotificationLevel } from "./types";

export const RUN_NOTIFICATION_LEVEL_LABELS: Readonly<Record<RunNotificationLevel, string>> = {
  silent: "Silent",
  blocked_only: "Blocked only",
  milestones: "Milestones",
};

export const RUN_NOTIFICATION_LEVEL_DESCRIPTIONS: Readonly<Record<RunNotificationLevel, string>> = {
  silent: "No notifications for this task",
  blocked_only: "Blocked, questions, stuck, and failed runs",
  milestones: "All run milestone events",
};

export function isRunNotificationLevel(value: unknown): value is RunNotificationLevel {
  return typeof value === "string" && (RUN_NOTIFICATION_LEVELS as readonly string[]).includes(value);
}

/**
 * Resolves the effective notification level for a task: explicit per-task override,
 * falling back to the project's default, and finally `blocked_only`.
 */
export function resolveRunNotificationLevel(
  projectLevel?: RunNotificationLevel | null,
  taskLevel?: RunNotificationLevel | null,
): RunNotificationLevel {
  return taskLevel ?? projectLevel ?? DEFAULT_RUN_NOTIFICATION_LEVEL;
}

/**
 * Whether a recorded run milestone should produce a notification at `level`.
 *
 * - `silent`: nothing.
 * - `blocked_only`: unresolved `blocked` (including pending approval), `question`,
 *   `stuck`, and `run_summary` with `state === "failed"`.
 * - `milestones`: every milestone event.
 */
export function shouldNotifyRunMilestone(level: RunNotificationLevel, detail: RunMilestoneDetail): boolean {
  if (level === "silent") return false;
  if (level === "milestones") return true;

  switch (detail.kind) {
    case "blocked":
      return detail.approval?.decision === undefined;
    case "question":
    case "stuck":
      return true;
    case "turn_nudge":
      return false;
    case "run_summary":
      return detail.state === "failed";
    default:
      return false;
  }
}

/**
 * Whether an `agent_run.updated` state transition should notify at `level`.
 *
 * - `silent`: nothing.
 * - `blocked_only`: `waiting_for_approval` and `failed`.
 * - `milestones`: `waiting_for_approval`, `finished`, `failed`, and `stopped`.
 */
export function shouldNotifyRunState(level: RunNotificationLevel, state: AgentRunState): boolean {
  if (level === "silent") return false;
  if (level === "blocked_only") {
    return state === "waiting_for_approval" || state === "failed";
  }
  return state === "waiting_for_approval" || state === "finished" || state === "failed" || state === "stopped";
}

/** Whether an umbrella child batch completion (`agent_run_child.updated`) should notify at `level`. */
export function shouldNotifyBatchFinished(level: RunNotificationLevel): boolean {
  return level === "milestones";
}

/** Whether non-run task notifications (completion, needsHuman, awaitingApproval) are permitted at `level`. */
export function shouldNotifyTaskEvent(level: RunNotificationLevel): boolean {
  return level !== "silent";
}

export interface RunMilestoneNotificationCopy {
  readonly titleSuffix: string;
  readonly body: string;
}

const RUN_END_TITLES = {
  finished: "Agent run finished",
  failed: "Agent run failed",
  stopped: "Agent run stopped",
} as const;

function blockedTitle({ approval }: Extract<RunMilestoneDetail, { kind: "blocked" }>): string {
  if (!approval) return "Run blocked";
  if (approval.decision?.outcome === "approved") return "Approval granted";
  return approval.decision?.outcome === "rejected" ? "Approval rejected" : "Approval needed";
}

/** Human-readable notification title suffix and body for any run milestone detail. */
export function describeRunMilestone(detail: RunMilestoneDetail): RunMilestoneNotificationCopy {
  switch (detail.kind) {
    case "stuck":
      return { titleSuffix: "Agent run looks stuck", body: detail.summary };
    case "blocked":
      return { titleSuffix: blockedTitle(detail), body: detail.reason };
    case "question":
      return { titleSuffix: "Agent asked a question", body: detail.question };
    case "run_summary":
      return { titleSuffix: RUN_END_TITLES[detail.state], body: formatRunSummaryBody(detail) };
    default:
      return describeProgressMilestone(detail);
  }
}

function stepCount(steps: readonly unknown[]): string {
  return `${String(steps.length)} step${steps.length === 1 ? "" : "s"}`;
}

function describeStepDone(detail: Extract<RunMilestoneDetail, { kind: "step_done" }>): RunMilestoneNotificationCopy {
  const outcome = detail.skipped ? "skipped" : "done";
  return {
    titleSuffix: `Step ${String(detail.index)}/${String(detail.total)} ${outcome}`,
    body: detail.text,
  };
}

function describeTurnNudge(detail: Extract<RunMilestoneDetail, { kind: "turn_nudge" }>): RunMilestoneNotificationCopy {
  return {
    titleSuffix: detail.phase === "nudged" ? "Agent turn reminder sent" : "Agent turn reminder escalated",
    body: `The turn ended at ${detail.turnCompletedAt}.`,
  };
}

function describeProgressMilestone(
  detail: Exclude<RunMilestoneDetail, { kind: "stuck" | "blocked" | "question" | "run_summary" }>,
): RunMilestoneNotificationCopy {
  switch (detail.kind) {
    case "plan_set":
      return { titleSuffix: "Plan created", body: stepCount(detail.steps) };
    case "plan_changed":
      return { titleSuffix: "Plan updated", body: stepCount(detail.steps) };
    case "step_done":
      return describeStepDone(detail);
    case "checks_result":
      return {
        titleSuffix: detail.status === "passed" ? "Checks passed" : "Checks failed",
        body: detail.summary ? `${detail.command}: ${detail.summary}` : detail.command,
      };
    case "checkpoint":
      return {
        titleSuffix: `Checkpoint ${String(detail.stepIndex)}`,
        body: detail.summary.trim() || detail.status,
      };
    case "turn_nudge":
      return describeTurnNudge(detail);
    default:
      return describeRequestMilestone(detail);
  }
}

function describeRequestMilestone(
  detail: Extract<RunMilestoneDetail, { kind: "steered" | "pause_requested" | "resumed" | "stopped" }>,
): RunMilestoneNotificationCopy {
  switch (detail.kind) {
    case "steered":
      return { titleSuffix: "Run steered", body: detail.text };
    case "pause_requested":
      return { titleSuffix: "Pause requested", body: `Requested by ${detail.actor}` };
    case "resumed":
      return { titleSuffix: "Run resumed", body: `Resumed by ${detail.actor}` };
    case "stopped":
      return { titleSuffix: "Stop requested", body: `Stopped by ${detail.actor}` };
  }
}

function formatRunSummaryBody(detail: Extract<RunMilestoneDetail, { kind: "run_summary" }>): string {
  const parts: string[] = [];
  if (detail.diffStat) {
    const files = detail.diffStat.filesChanged;
    parts.push(`${String(files)} file${files === 1 ? "" : "s"} changed`);
  }
  if (detail.branch) {
    parts.push(detail.branch);
  }
  if (parts.length > 0) return parts.join(" · ");
  switch (detail.state) {
    case "finished":
      return "The run completed.";
    case "failed":
      return "The run ended with an error.";
    case "stopped":
      return "The run was stopped.";
  }
}
