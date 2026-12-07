import type { Project, Task } from "../types";
import type { ProjectTimeSummary, TaskTimeRow, WeeklyProjectTimeRow } from "./model";
import { getTaskTiming, isCompletedTaskStatus } from "./timing";
import { compareTasks } from "../entities";
import { checklistProgress } from "../checklist";
import { taskCode } from "../ticket-codes";
import { isoWeekKey } from "./format";

/**
 * Aggregates spent time and task counts grouped by project.
 */
export function aggregateTimeByProject(
  projects: readonly Project[],
  tasks: readonly Task[],
  nowMs?: number,
): ProjectTimeSummary[] {
  const tasksByProject = new Map<string, Task[]>();
  for (const task of tasks) {
    const group = tasksByProject.get(task.projectId);
    if (group) {
      group.push(task);
    } else {
      tasksByProject.set(task.projectId, [task]);
    }
  }

  const summaries: ProjectTimeSummary[] = projects.map((project) => {
    const projectTasks = tasksByProject.get(project.id) ?? [];
    let completedTasks = 0;
    let timedCompletedTasks = 0;
    let completedSpentMs = 0;
    let inProgressTasks = 0;
    let totalSpentMs = 0;

    for (const task of projectTasks) {
      const timing = getTaskTiming(task, nowMs);
      const isCompleted = isCompletedTaskStatus(task);
      if (isCompleted) {
        completedTasks += 1;
        if (timing.spentMs !== undefined) {
          timedCompletedTasks += 1;
          completedSpentMs += timing.spentMs;
        }
      } else if (task.status === "in_progress") {
        inProgressTasks += 1;
      }
      if (timing.spentMs !== undefined) {
        totalSpentMs += timing.spentMs;
      }
    }

    const averageSpentMs =
      timedCompletedTasks > 0 ? Math.round(completedSpentMs / timedCompletedTasks) : 0;

    return {
      projectId: project.id,
      projectName: project.name,
      projectKey: project.key,
      completedTasks,
      inProgressTasks,
      totalTasks: projectTasks.length,
      totalSpentMs,
      averageSpentMs,
    };
  });

  return summaries.sort(
    (a, b) =>
      b.totalSpentMs - a.totalSpentMs ||
      b.completedTasks - a.completedTasks ||
      a.projectName.localeCompare(b.projectName),
  );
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
  const orderedProjects = aggregateTimeByProject(projects, tasks, nowMs);
  const projectMap = new Map(projects.map((project) => [project.id, project]));
  const tasksByProject = new Map<string, Task[]>();

  for (const task of tasks) {
    if (!projectMap.has(task.projectId)) continue;
    const list = tasksByProject.get(task.projectId);
    if (list) {
      list.push(task);
    } else {
      tasksByProject.set(task.projectId, [task]);
    }
  }

  const rows: TaskTimeRow[] = [];
  for (const summary of orderedProjects) {
    const project = projectMap.get(summary.projectId);
    if (!project) continue;
    const projectTasks = tasksByProject.get(project.id) ?? [];

    const withTiming = projectTasks.map((task) => ({
      task,
      timing: getTaskTiming(task, nowMs),
    }));

    withTiming.sort(
      (a, b) =>
        (b.timing.spentMs ?? 0) - (a.timing.spentMs ?? 0) || compareTasks(a.task, b.task),
    );

    for (const { task, timing } of withTiming) {
      const progress = checklistProgress(task.checklist);
      rows.push({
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
      });
    }
  }

  return rows;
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
  const buckets = new Map<
    string,
    {
      week: string;
      projectId: string;
      projectName: string;
      projectKey: string | undefined;
      completedTasks: number;
      totalSpentMs: number;
    }
  >();

  for (const task of tasks) {
    const project = projectsById.get(task.projectId);
    if (!project) continue;

    const timing = getTaskTiming(task, nowMs);
    const completed = isCompletedTaskStatus(task);
    if (!completed && (timing.spentMs === undefined || timing.spentMs === 0)) continue;

    const timestampForWeek = task.completedAt ?? task.startedAt ?? task.updatedAt;
    const week = isoWeekKey(timestampForWeek);
    const bucketKey = `${week}::${project.id}`;
    const existing = buckets.get(bucketKey);

    if (existing) {
      if (completed) existing.completedTasks += 1;
      existing.totalSpentMs += timing.spentMs ?? 0;
    } else {
      buckets.set(bucketKey, {
        week,
        projectId: project.id,
        projectName: project.name,
        projectKey: project.key,
        completedTasks: completed ? 1 : 0,
        totalSpentMs: timing.spentMs ?? 0,
      });
    }
  }

  return [...buckets.values()].sort(
    (a, b) =>
      b.week.localeCompare(a.week) ||
      b.totalSpentMs - a.totalSpentMs ||
      a.projectName.localeCompare(b.projectName),
  );
}
