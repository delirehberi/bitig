import { compareTasks, isHiddenUnderUmbrella, type HierarchyMode, type Task, type TaskPriority } from "@bitig/core";
import { isFeedbackTask } from "../../../domain/feedback-tasks";

export const SHOW_SUBTASKS_STORAGE_KEY = "bitig:show-subtasks";

function localStorageOrNull(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage as Storage | undefined;
    return typeof storage?.getItem === "function" && typeof storage.setItem === "function" ? storage : null;
  } catch {
    return null;
  }
}

export function readShowSubtasks(): boolean {
  const storage = localStorageOrNull();
  if (!storage) return false;
  try {
    return storage.getItem(SHOW_SUBTASKS_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeShowSubtasks(value: boolean): void {
  const storage = localStorageOrNull();
  if (!storage) return;
  try {
    storage.setItem(SHOW_SUBTASKS_STORAGE_KEY, value ? "true" : "false");
  } catch {
    // Ignore storage write failures (private browsing, quota, or stubbed environments).
  }
}

export interface TaskFilterCounts {
  readonly needsHumanCount: number;
  readonly awaitingApprovalCount: number;
  readonly feedbackCount: number;
  readonly blockedCount: number;
  readonly stalledCount: number;
}

export function computeTaskFilterCounts(
  tasks: readonly Task[],
  selectedProjectId: string | undefined,
  isBlocked: (task: Task) => boolean,
  isStalled: (task: Task) => boolean = () => false,
): TaskFilterCounts {
  let needsHumanCount = 0;
  let awaitingApprovalCount = 0;
  let feedbackCount = 0;
  let blockedCount = 0;
  let stalledCount = 0;

  for (const task of tasks) {
    if (selectedProjectId && task.projectId !== selectedProjectId) continue;
    if (task.needsHuman !== undefined) needsHumanCount += 1;
    if (task.pendingApproval === true) {
      awaitingApprovalCount += 1;
      if (isFeedbackTask(task)) feedbackCount += 1;
    }
    if (isBlocked(task)) blockedCount += 1;
    if (isStalled(task)) stalledCount += 1;
  }

  return { needsHumanCount, awaitingApprovalCount, feedbackCount, blockedCount, stalledCount };
}

function matchesSearchQuery(task: Task, searchQuery: string): boolean {
  if (!searchQuery) return true;
  const q = searchQuery.toLowerCase();
  if (task.title.toLowerCase().includes(q) || task.description.toLowerCase().includes(q)) {
    return true;
  }
  return task.labels ? task.labels.some((l) => l.toLowerCase().includes(q)) : false;
}

export interface FilterTasksOptions {
  readonly tasks: readonly Task[];
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly selectedProjectId: string | undefined;
  readonly effectiveHierarchyMode: HierarchyMode;
  readonly showSubtasks: boolean;
  readonly needsHumanOnly: boolean;
  readonly awaitingApprovalOnly: boolean;
  readonly feedbackOnly: boolean;
  readonly blockedOnly: boolean;
  readonly stalledOnly?: boolean | undefined;
  readonly priorityFilter: TaskPriority | "";
  readonly searchQuery: string;
  readonly isBlocked: (task: Task) => boolean;
  readonly isStalled?: ((task: Task) => boolean) | undefined;
}

function matchesApprovalFilters(task: Task, opts: FilterTasksOptions): boolean {
  if (!opts.awaitingApprovalOnly) return true;
  if (task.pendingApproval !== true) return false;
  return !opts.feedbackOnly || isFeedbackTask(task);
}

function matchesAttentionFilters(task: Task, opts: FilterTasksOptions): boolean {
  if (opts.needsHumanOnly && task.needsHuman === undefined) return false;
  if (!matchesApprovalFilters(task, opts)) return false;
  if (opts.blockedOnly && !opts.isBlocked(task)) return false;
  return !opts.stalledOnly || opts.isStalled?.(task) === true;
}

export function filterAndSortTasks(opts: FilterTasksOptions): Task[] {
  const hasActiveFilter =
    opts.searchQuery.trim().length > 0 ||
    opts.priorityFilter !== "" ||
    opts.needsHumanOnly ||
    opts.blockedOnly ||
    Boolean(opts.stalledOnly) ||
    opts.awaitingApprovalOnly;
  const hideUmbrellaChildren = opts.effectiveHierarchyMode === "explicit" && !opts.showSubtasks && !hasActiveFilter;

  return opts.tasks
    .filter((task) => {
      if (opts.selectedProjectId && task.projectId !== opts.selectedProjectId) return false;
      if (hideUmbrellaChildren && isHiddenUnderUmbrella(task, opts.tasksById, opts.effectiveHierarchyMode)) {
        return false;
      }
      if (!matchesAttentionFilters(task, opts)) return false;
      if (opts.priorityFilter && task.priority !== opts.priorityFilter) return false;
      return matchesSearchQuery(task, opts.searchQuery);
    })
    .sort(compareTasks);
}
