import { taskCode } from "../ticket-codes";
import type { Task } from "../types";

const MS_PER_SECOND = 1_000;

const SECONDS_PER_MINUTE = 60;

export const MINUTES_PER_HOUR = 60;

export const HOURS_PER_DAY = 24;

export const DAYS_PER_WEEK = 7;

export const MS_PER_MINUTE = MS_PER_SECOND * SECONDS_PER_MINUTE;

export const MS_PER_HOUR = MS_PER_MINUTE * MINUTES_PER_HOUR;

export const MS_PER_DAY = MS_PER_HOUR * HOURS_PER_DAY;

export const ISO_THURSDAY_OFFSET = 4;

export const ISO_SUNDAY_DAY = 7;

export interface TaskTiming {
  readonly createdAt: string;
  readonly startedAt: string | undefined;
  readonly completedAt: string | undefined;
  /** Milliseconds between `createdAt` and `startedAt` when `startedAt` is recorded. */
  readonly leadTimeMs: number | undefined;
  /** Active work duration in milliseconds (`completedAt - (startedAt ?? createdAt)`, or elapsed since `startedAt`). */
  readonly spentMs: number | undefined;
  /** Total elapsed milliseconds from `createdAt` to `completedAt` when completed. */
  readonly totalTurnaroundMs: number | undefined;
}

export interface SubtaskTiming {
  readonly index: number;
  readonly text: string;
  readonly done: boolean;
  readonly startedAt: string | undefined;
  readonly completedAt: string | undefined;
  readonly spentMs: number | undefined;
}

export interface ProjectTimeSummary {
  readonly projectId: string;
  readonly projectName: string;
  readonly projectKey: string | undefined;
  readonly completedTasks: number;
  readonly inProgressTasks: number;
  readonly totalTasks: number;
  readonly totalSpentMs: number;
  readonly averageSpentMs: number;
}

export interface WeeklyProjectTimeRow {
  readonly week: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly projectKey: string | undefined;
  readonly completedTasks: number;
  readonly totalSpentMs: number;
}

export interface TaskTimeRow {
  readonly projectId: string;
  readonly projectName: string;
  readonly projectKey: string | undefined;
  readonly taskId: string;
  readonly taskCode: string | undefined;
  readonly taskTitle: string;
  readonly status: Task["status"];
  readonly priority: Task["priority"];
  readonly createdAt: string;
  readonly startedAt: string | undefined;
  readonly completedAt: string | undefined;
  readonly leadTimeMs: number | undefined;
  readonly spentMs: number;
  readonly subtasksDone: number;
  readonly subtasksTotal: number;
}

export type TimeCsvExportMode = "by_week" | "by_project";
