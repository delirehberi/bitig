import {
  DEFAULT_HIERARCHY_MODE,
  extractTaskMentions,
  hasExplicitUmbrellaMarker,
  type AgentRun,
  type DependencyLinks,
  type HierarchyLinks,
  type HierarchyMode,
  type Task,
  type TaskActivityEntry,
  type TaskLinks,
  type TaskPriority,
  type TaskStatus,
  type getTaskTiming,
} from "@bitig/core";
import type { TaskT3ModalContext } from "./types";

export const ICON_SIZE = 16;

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  done: "Done",
  archived: "Archived",
};

export const PRIORITY_BADGES: Record<TaskPriority, string> = {
  urgent: "bg-danger-soft text-danger border-danger/30 font-bold",
  high: "bg-accent-soft text-accent-ink border-accent/30 font-semibold",
  medium: "bg-rule-strong text-ink border-rule",
  low: "bg-paper-3 text-ink-2 border-rule",
  trivial: "bg-paper-3 text-ink-3 border-rule",
};

function formatCreatedAction(entry: TaskActivityEntry): string {
  return entry.toStatus && entry.toStatus !== "todo"
    ? `created task in ${STATUS_LABELS[entry.toStatus]}`
    : "created task";
}

function formatStatusChangedAction(entry: TaskActivityEntry): string {
  if (entry.fromStatus && entry.toStatus) {
    return `moved from ${STATUS_LABELS[entry.fromStatus]} to ${STATUS_LABELS[entry.toStatus]}`;
  }
  return entry.toStatus ? `moved to ${STATUS_LABELS[entry.toStatus]}` : "changed status";
}

function formatDependencyOverrideAction(entry: TaskActivityEntry): string {
  const verb = entry.toStatus === "done" ? "completed" : "started";
  const blocked = entry.blockedBy ? entry.blockedBy.join(", ") : "dependencies";
  return `${verb} despite unfinished ${blocked}`;
}

export function formatActivityAction(entry: TaskActivityEntry): string {
  switch (entry.action) {
    case "created":
      return formatCreatedAction(entry);
    case "status_changed":
      return formatStatusChangedAction(entry);
    case "completed":
      return "completed task";
    case "updated":
      return "updated task";
    case "dependency_override":
      return formatDependencyOverrideAction(entry);
  }
}

export function getTaskSpentMs(
  task: Task,
  timing: ReturnType<typeof getTaskTiming>,
): number | undefined {
  return task.startedAt !== undefined || task.completedAt !== undefined
    ? timing.spentMs
    : undefined;
}

export function hasUnfinishedDependencies(dependencies: DependencyLinks | undefined): boolean {
  if (!dependencies) return false;
  return dependencies.dependsOn.some((dep) => dep.status !== "done" && dep.status !== "archived");
}

function resolveActiveRunForChildren(
  taskId: string,
  t3Context: TaskT3ModalContext | null,
  agentRun: AgentRun | null | undefined,
): AgentRun | null {
  if (t3Context?.taskId === taskId) return t3Context.run;
  if (agentRun?.taskId === taskId) return agentRun;
  return null;
}

function hasChecklistMentions(task: Task): boolean {
  if (!task.checklist) return false;
  return task.checklist.some((item) => extractTaskMentions(item.text).length > 0);
}

function hasLegacyCandidateChildren(
  task: Task,
  dependencies: DependencyLinks | undefined,
  links: TaskLinks | undefined,
): boolean {
  if (hasExplicitUmbrellaMarker(task) || hasChecklistMentions(task)) return true;
  if (dependencies && dependencies.dependents.length > 0) return true;
  return Boolean(links && links.mentions.length > 0);
}

interface CandidateChildrenInput {
  readonly task: Task;
  readonly isUmbrella: boolean | undefined;
  readonly hierarchy: HierarchyLinks | undefined;
  readonly hierarchyMode: HierarchyMode | undefined;
  readonly dependencies: DependencyLinks | undefined;
  readonly links: TaskLinks | undefined;
  readonly t3Context: TaskT3ModalContext | null;
  readonly agentRun: AgentRun | null | undefined;
}

function isRunWaitingOnChild(run: AgentRun | null): boolean {
  if (!run) return false;
  return run.state === "waiting_subagent" || run.waitingForTaskId !== undefined;
}

export function computeHasCandidateChildren(input: CandidateChildrenInput): boolean {
  if (input.isUmbrella === true) return true;
  if (input.hierarchy && input.hierarchy.children.length > 0) return true;
  const activeRun = resolveActiveRunForChildren(input.task.id, input.t3Context, input.agentRun);
  if (isRunWaitingOnChild(activeRun)) return true;
  const mode = input.hierarchyMode ?? DEFAULT_HIERARCHY_MODE;
  return (
    mode === "legacy" &&
    hasLegacyCandidateChildren(input.task, input.dependencies, input.links)
  );
}
