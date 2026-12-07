import type { Project, Task } from "../types";
import type { ProjectTimeSummary, TaskTimeRow, WeeklyProjectTimeRow } from "./model";
import { getTaskTiming, isCompletedTaskStatus } from "./timing";
import { compareTasks } from "../entities";
import { checklistProgress } from "../checklist";
import { taskCode } from "../ticket-codes";
import { isoWeekKey } from "./format";

function groupByProject(tasks: readonly Task[]): Map<string, Task[]> {
  const grouped = new Map<string, Task[]>();
  for (const task of tasks) {
    const group = grouped.get(task.projectId);
    if (group) {
      group.push(task);
    } else {
      grouped.set(task.projectId, [task]);
    }
  }
  return grouped;
}

function summarizeProject(
  project: Project,
  projectTasks: readonly Task[],
  nowMs: number | undefined,
): ProjectTimeSummary {
  const timed = projectTasks.map((task) => ({ task, spentMs: getTaskTiming(task, nowMs).spentMs }));
  const completed = timed.filter(({ task }) => isCompletedTaskStatus(task));
  const completedSpent = completed.flatMap(({ spentMs }) => (spentMs === undefined ? [] : [spentMs]));
  const completedSpentMs = completedSpent.reduce((total, ms) => total + ms, 0);
  return {
    projectId: project.id,
    projectName: project.name,
    projectKey: project.key,
    completedTasks: completed.length,
    inProgressTasks: projectTasks.filter((task) => task.status === "in_progress").length,
    totalTasks: projectTasks.length,
    totalSpentMs: timed.reduce((total, { spentMs }) => total + (spentMs ?? 0), 0),
    averageSpentMs:
      completedSpent.length > 0 ? Math.round(completedSpentMs / completedSpent.length) : 0,
  };
}

/**
 * Aggregates spent time and task counts grouped by project.
 */
export function aggregateTimeByProject(
  projects: readonly Project[],
  tasks: readonly Task[],
  nowMs?: number,
): ProjectTimeSummary[] {
  const tasksByProject = groupByProject(tasks);
  return projects
    .map((project) => summarizeProject(project, tasksByProject.get(project.id) ?? [], nowMs))
    .sort(
      (a, b) =>
        b.totalSpentMs - a.totalSpentMs ||
        b.completedTasks - a.completedTasks ||
        a.projectName.localeCompare(b.projectName),
    );
}

/** One project's task rows, by spent time descending, then canonical task order. */
function projectTaskRows(
  project: Project,
  projectTasks: readonly Task[],
  nowMs: number | undefined,
): TaskTimeRow[] {
  const withTiming = projectTasks.map((task) => ({ task, timing: getTaskTiming(task, nowMs) }));
  withTiming.sort(
    (a, b) => (b.timing.spentMs ?? 0) - (a.timing.spentMs ?? 0) || compareTasks(a.task, b.task),
  );
  return withTiming.map(({ task, timing }) => {
    const progress = checklistProgress(task.checklist);
    return {
      projectId: project.id,
      projectName: project.name,
      projectKey: project.key,
      taskId: task.id,
      taskCode: taskCode(task, project),
      taskTitle: task.title,
      status: task.status,
      priority: task.priority,
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      completedAt: task.completedAt,
      leadTimeMs: timing.leadTimeMs,
      spentMs: timing.spentMs ?? 0,
      subtasksDone: progress.done,
      subtasksTotal: progress.total,
    };
  });
}

/**
 * Lists task-by-task time and lifecycle rows across `projects`, ordered by project summary
 * rank and within each project by spent time descending (falling back to canonical task order).
 */
export function listTaskTimeRows(
  projects: readonly Project[],
  tasks: readonly Task[],
  nowMs?: number,
): TaskTimeRow[] {
  const projectMap = new Map(projects.map((project) => [project.id, project]));
  const tasksByProject = groupByProject(tasks);
  return aggregateTimeByProject(projects, tasks, nowMs).flatMap((summary) => {
    const project = projectMap.get(summary.projectId);
    if (!project) return [];
    return projectTaskRows(project, tasksByProject.get(project.id) ?? [], nowMs);
  });
}

interface WeekBucket {
  week: string;
  projectId: string;
  projectName: string;
  projectKey: string | undefined;
  completedTasks: number;
  totalSpentMs: number;
}

/** Adds a task to its project's ISO-week bucket; untouched open tasks are left out. */
function addToWeekBucket(
  buckets: Map<string, WeekBucket>,
  project: Project,
  task: Task,
  nowMs: number | undefined,
): void {
  const spentMs = getTaskTiming(task, nowMs).spentMs ?? 0;
  const completed = isCompletedTaskStatus(task);
  if (!completed && spentMs === 0) return;

  const week = isoWeekKey(task.completedAt ?? task.startedAt ?? task.updatedAt);
  const bucketKey = `${week}::${project.id}`;
  const bucket = buckets.get(bucketKey) ?? {
    week,
    projectId: project.id,
    projectName: project.name,
    projectKey: project.key,
    completedTasks: 0,
    totalSpentMs: 0,
  };
  bucket.completedTasks += completed ? 1 : 0;
  bucket.totalSpentMs += spentMs;
  buckets.set(bucketKey, bucket);
}

/**
 * Aggregates spent time grouped by ISO week and project, newest week first.
 */
export function aggregateTimeByProjectAndWeek(
  projects: readonly Project[],
  tasks: readonly Task[],
  nowMs?: number,
): WeeklyProjectTimeRow[] {
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const buckets = new Map<string, WeekBucket>();
  for (const task of tasks) {
    const project = projectsById.get(task.projectId);
    if (project) addToWeekBucket(buckets, project, task, nowMs);
  }
  return [...buckets.values()].sort(
    (a, b) =>
      b.week.localeCompare(a.week) ||
      b.totalSpentMs - a.totalSpentMs ||
      a.projectName.localeCompare(b.projectName),
  );
}
