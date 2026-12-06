import {
  DEFAULT_HIERARCHY_MODE,
  extractTaskMentions,
  hasExplicitUmbrellaMarker,
  type AgentRun,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@bitig/core";
import { agentNameForT3, STATE_LABELS } from "../t3-run-state";
import type { TaskCommentsT3Context } from "../TaskComments";
import type { TaskDetailPageProps } from "./types";

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
  trivial: "Trivial",
};

export const PRIORITY_BADGES: Record<TaskPriority, string> = {
  urgent: "bg-danger-soft text-danger border-danger/30 font-bold",
  high: "bg-accent-soft text-accent-ink border-accent/30 font-semibold",
  medium: "bg-rule-strong text-ink border-rule",
  low: "bg-paper-3 text-ink-2 border-rule",
  trivial: "bg-paper-3 text-ink-3 border-rule",
};

export function isClosedStatus(status: TaskStatus): boolean {
  return status === "done" || status === "archived";
}

export function progressWidth(done: number, total: number): string {
  return `${String(Math.round((done / total) * 100))}%`;
}

export function waitingChipLabel(
  t3: TaskCommentsT3Context | undefined,
  needsHuman: string | undefined,
): string {
  const agentName = agentNameForT3(t3);
  if (t3 !== undefined) return `${agentName} is waiting for you`;
  return needsHuman ? `Needs you: ${needsHuman}` : "Waiting for you";
}

export function runDotClass(run: AgentRun, needsHuman: string | undefined): string {
  if (run.state === "waiting_for_approval" || needsHuman !== undefined) return "bg-accent";
  return run.state === "working" ? "bg-ok" : "bg-ink-3";
}

export function runStateLabel(run: AgentRun, needsHuman: string | undefined): string {
  const waiting =
    run.state === "waiting_for_approval" || (needsHuman !== undefined && run.state !== "working");
  return waiting ? "Waiting for input" : STATE_LABELS[run.state];
}

type RelatedTasks = Pick<TaskDetailPageProps, "hierarchy" | "links" | "dependencies">;

export function findWaitingForCode(
  run: AgentRun | null,
  { hierarchy, links, dependencies }: RelatedTasks,
): string | undefined {
  const waitingForTaskId = run?.waitingForTaskId;
  if (waitingForTaskId === undefined) return undefined;
  return [
    ...(hierarchy?.children ?? []),
    ...(links?.mentions ?? []),
    ...(dependencies?.dependents ?? []),
  ].find((related) => related.id === waitingForTaskId)?.code;
}

/** Signals that only count as children when the workspace still infers hierarchy (legacy mode). */
function hasLegacyChildSignals(task: Task, { links, dependencies }: RelatedTasks): boolean {
  return (
    hasExplicitUmbrellaMarker(task) ||
    Boolean(task.checklist?.some((item) => extractTaskMentions(item.text).length > 0)) ||
    (dependencies?.dependents.length ?? 0) > 0 ||
    (links?.mentions.length ?? 0) > 0
  );
}

function isRunWaitingOnChildren(run: AgentRun | null): boolean {
  return run?.state === "waiting_subagent" || run?.waitingForTaskId !== undefined;
}

export function hasCandidateChildren(props: TaskDetailPageProps, run: AgentRun | null): boolean {
  const { task, isUmbrella, hierarchy, hierarchyMode } = props;
  if (isUmbrella === true) return true;
  if ((hierarchy?.children.length ?? 0) > 0) return true;
  if (isRunWaitingOnChildren(run)) return true;
  return (hierarchyMode ?? DEFAULT_HIERARCHY_MODE) === "legacy" && hasLegacyChildSignals(task, props);
}
