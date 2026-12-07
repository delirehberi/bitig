import type { Project, Task } from "../types";
import type { TaskTimeRow, TimeCsvExportMode, WeeklyProjectTimeRow } from "./model";
import { aggregateTimeByProjectAndWeek, listTaskTimeRows } from "./summaries";
import { MS_PER_MINUTE, MS_PER_HOUR } from "./model";
import { formatDuration } from "./format";

const DECIMAL_PLACES = 100;

const FORMULA_PREFIXES = new Set(["=", "+", "-", "@", "\t", "\r"]);

function roundToTwoDecimals(value: number): number {
  return Math.round(value * DECIMAL_PLACES) / DECIMAL_PLACES;
}

function escapeCsvCell(raw: string | number): string {
  const text = String(raw);
  const firstChar = text[0];
  const safeText = firstChar !== undefined && FORMULA_PREFIXES.has(firstChar) ? `'${text}` : text;
  if (safeText.includes(",") || safeText.includes('"') || safeText.includes("\n") || safeText.includes("\r")) {
    return `"${safeText.replaceAll('"', '""')}"`;
  }
  return safeText;
}

const WEEK_HEADER = [
  "Week",
  "Project Key",
  "Project Name",
  "Completed Tasks",
  "Total Spent (Minutes)",
  "Total Spent (Hours)",
  "Formatted Duration",
];

const TASK_HEADER = [
  "Project Key",
  "Project Name",
  "Task Code",
  "Task Title",
  "Status",
  "Priority",
  "Created At",
  "Started At",
  "Completed At",
  "Lead Time (Minutes)",
  "Spent (Minutes)",
  "Spent (Hours)",
  "Formatted Duration",
  "Subtasks",
];

function weekCells(row: WeeklyProjectTimeRow): (string | number)[] {
  return [
    row.week,
    row.projectKey ?? "",
    row.projectName,
    row.completedTasks,
    roundToTwoDecimals(row.totalSpentMs / MS_PER_MINUTE),
    roundToTwoDecimals(row.totalSpentMs / MS_PER_HOUR),
    formatDuration(row.totalSpentMs),
  ];
}

function taskCells(row: TaskTimeRow): (string | number)[] {
  return [
    row.projectKey ?? "",
    row.projectName,
    row.taskCode ?? "",
    row.taskTitle,
    row.status,
    row.priority ?? "",
    row.createdAt,
    row.startedAt ?? "",
    row.completedAt ?? "",
    row.leadTimeMs !== undefined ? roundToTwoDecimals(row.leadTimeMs / MS_PER_MINUTE) : "",
    roundToTwoDecimals(row.spentMs / MS_PER_MINUTE),
    roundToTwoDecimals(row.spentMs / MS_PER_HOUR),
    formatDuration(row.spentMs),
    row.subtasksTotal > 0 ? `${String(row.subtasksDone)}/${String(row.subtasksTotal)}` : "",
  ];
}

function toCsv(header: readonly string[], rows: readonly (string | number)[][]): string {
  return [header.join(","), ...rows.map((cells) => cells.map(escapeCsvCell).join(","))].join("\n");
}

/**
 * Exports spent time as an RFC 4180 CSV string, either grouped by project & ISO week (`by_week`)
 * or as task-by-task detail rows per project (`by_project`).
 */
export function exportTimeSpentCsv(
  projects: readonly Project[],
  tasks: readonly Task[],
  mode: TimeCsvExportMode,
  nowMs?: number,
): string {
  if (mode === "by_week") {
    return toCsv(WEEK_HEADER, aggregateTimeByProjectAndWeek(projects, tasks, nowMs).map(weekCells));
  }
  return toCsv(TASK_HEADER, listTaskTimeRows(projects, tasks, nowMs).map(taskCells));
}
