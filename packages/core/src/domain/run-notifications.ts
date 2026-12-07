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
export function shouldNotifyRunMilestone(
  level: RunNotificationLevel,
  detail: RunMilestoneDetail,
): boolean {
  if (level === "silent") return false;
  if (level === "milestones") return true;

  switch (detail.kind) {
    case "blocked":
      return detail.approval?.decision === undefined;
    case "question":
    case "stuck":
      return true;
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
export function shouldNotifyRunState(
  level: RunNotificationLevel,
  state: AgentRunState,
): boolean {
  if (level === "silent") return false;
  if (level === "blocked_only") {
    return state === "waiting_for_approval" || state === "failed";
  }
  return (
    state === "waiting_for_approval" ||
    state === "finished" ||
    state === "failed" ||
    state === "stopped"
  );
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

/** Human-readable notification title suffix and body for any run milestone detail. */
export function describeRunMilestone(detail: RunMilestoneDetail): RunMilestoneNotificationCopy {
  switch (detail.kind) {
    case "stuck":
      return { titleSuffix: "Agent run looks stuck", body: detail.summary };
    case "blocked":
      if (detail.approval?.decision?.outcome === "approved") {
        return { titleSuffix: "Approval granted", body: detail.reason };
      }
      if (detail.approval?.decision?.outcome === "rejected") {
        return { titleSuffix: "Approval rejected", body: detail.reason };
      }
      if (detail.approval) {
        return { titleSuffix: "Approval needed", body: detail.reason };
      }
      return { titleSuffix: "Run blocked", body: detail.reason };
    case "question":
      return { titleSuffix: "Agent asked a question", body: detail.question };
    case "run_summary": {
      const titleSuffix =
        detail.state === "finished"
          ? "Agent run finished"
          : detail.state === "failed"
            ? "Agent run failed"
            : "Agent run stopped";
      return { titleSuffix, body: formatRunSummaryBody(detail) };
    }
    default:
      return describeProgressMilestone(detail);
  }
}

function describeProgressMilestone(detail: Exclude<RunMilestoneDetail, { kind: "stuck" | "blocked" | "question" | "run_summary" }>): RunMilestoneNotificationCopy {
  switch (detail.kind) {
    case "plan_set":
      return {
        titleSuffix: "Plan created",
        body: `${String(detail.steps.length)} step${detail.steps.length === 1 ? "" : "s"}`,
      };
    case "plan_changed":
      return {
        titleSuffix: "Plan updated",
        body: `${String(detail.steps.length)} step${detail.steps.length === 1 ? "" : "s"}`,
      };
    case "step_done":
      return {
        titleSuffix: detail.skipped
          ? `Step ${String(detail.index)}/${String(detail.total)} skipped`
          : `Step ${String(detail.index)}/${String(detail.total)} done`,
        body: detail.text,
      };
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
    default:
      return describeRequestMilestone(detail);
  }
}

function describeRequestMilestone(detail: Extract<RunMilestoneDetail, { kind: "steered" | "pause_requested" | "resumed" | "stopped" }>): RunMilestoneNotificationCopy {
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

function formatRunSummaryBody(
  detail: Extract<RunMilestoneDetail, { kind: "run_summary" }>,
): string {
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
