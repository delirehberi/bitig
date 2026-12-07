import type { Project, Task } from "../types";
import type { TimeCsvExportMode } from "./model";
import { aggregateTimeByProjectAndWeek, listTaskTimeRows } from "./summaries";
import { MS_PER_MINUTE, MS_PER_HOUR } from "./model";
import { formatDuration } from "./format";
import { taskCode } from "../ticket-codes";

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
    const rows = aggregateTimeByProjectAndWeek(projects, tasks, nowMs);
    const header = [
      "Week",
      "Project Key",
      "Project Name",
      "Completed Tasks",
      "Total Spent (Minutes)",
      "Total Spent (Hours)",
      "Formatted Duration",
    ].join(",");

    const lines = rows.map((row) =>
      [
        row.week,
        row.projectKey ?? "",
        row.projectName,
        row.completedTasks,
        roundToTwoDecimals(row.totalSpentMs / MS_PER_MINUTE),
        roundToTwoDecimals(row.totalSpentMs / MS_PER_HOUR),
        formatDuration(row.totalSpentMs),
      ]
        .map(escapeCsvCell)
        .join(","),
    );
    return [header, ...lines].join("\n");
  }

  const taskRows = listTaskTimeRows(projects, tasks, nowMs);
  const header = [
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
  ].join(",");

  const lines = taskRows.map((row) =>
    [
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
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  return [header, ...lines].join("\n");
}
