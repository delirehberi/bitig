import type { Task } from "@bitig/core";
import type { InsertTaskRecord, TaskRecord } from "../schema";

function assignPlanningFields(task: Task, row: TaskRecord): void {
  if (row.parentId !== null) {
    task.parentId = row.parentId;
  }
  if (row.dueDate !== null) {
    task.dueDate = row.dueDate;
  }
  if (row.priority !== null) {
    task.priority = row.priority;
  }
  if (row.labels !== null) {
    task.labels = [...row.labels];
  }
  if (row.order !== null) {
    task.order = row.order;
  }
  if (row.checklist !== null) {
    task.checklist = row.checklist.map((item) => ({ ...item }));
  }
}

function assignGateFields(task: Task, row: TaskRecord): void {
  if (row.needsHuman !== null) {
    task.needsHuman = row.needsHuman;
  }
  if (row.pendingApproval === true) {
    task.pendingApproval = true;
  }
  if (row.dependsOn !== null && row.dependsOn.length > 0) {
    task.dependsOn = [...row.dependsOn];
  }
  if (row.runNotificationLevel !== null) {
    task.runNotificationLevel = row.runNotificationLevel;
  }
  if (row.number !== null) {
    task.number = row.number;
  }
  if (row.sourceThreadId !== null) {
    task.sourceThreadId = row.sourceThreadId;
  }
  if (row.roleId !== null) {
    task.roleId = row.roleId;
  }
}

function assignHistoryFields(task: Task, row: TaskRecord): void {
  if (row.startedAt !== null) {
    task.startedAt = new Date(row.startedAt).toISOString();
  }
  if (row.completedAt !== null) {
    task.completedAt = new Date(row.completedAt).toISOString();
  }
  if (row.createdBy !== null) {
    task.createdBy = row.createdBy;
  }
  if (row.startedBy !== null) {
    task.startedBy = row.startedBy;
  }
  if (row.completedBy !== null) {
    task.completedBy = row.completedBy;
  }
  if (row.updatedBy !== null) {
    task.updatedBy = row.updatedBy;
  }
  if (row.activity !== null) {
    task.activity = row.activity.map((entry) => ({ ...entry }));
  }
}

export function recordToTask(row: TaskRecord): Task {
  const task: Task = {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    description: row.description,
    status: row.status,
    isPublic: row.isPublic,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
  assignPlanningFields(task, row);
  assignGateFields(task, row);
  assignHistoryFields(task, row);
  return task;
}

export function activityColumn(task: Task) {
  return task.activity ? task.activity.map((entry) => ({ ...entry })) : null;
}

function planningColumns(task: Task) {
  return {
    parentId: task.parentId ?? null,
    dueDate: task.dueDate ?? null,
    priority: task.priority ?? null,
    labels: task.labels ? [...task.labels] : null,
    order: task.order ?? null,
    checklist: task.checklist ?? null,
  };
}

function gateColumns(task: Task) {
  return {
    needsHuman: task.needsHuman ?? null,
    pendingApproval: task.pendingApproval ?? null,
    dependsOn: task.dependsOn ? [...task.dependsOn] : null,
    runNotificationLevel: task.runNotificationLevel ?? null,
    roleId: task.roleId ?? null,
  };
}

function historyColumns(task: Task) {
  return {
    number: task.number ?? null,
    startedAt: task.startedAt !== undefined ? Date.parse(task.startedAt) : null,
    completedAt: task.completedAt !== undefined ? Date.parse(task.completedAt) : null,
    createdBy: task.createdBy ?? null,
    startedBy: task.startedBy ?? null,
    completedBy: task.completedBy ?? null,
    updatedBy: task.updatedBy ?? null,
    activity: activityColumn(task),
  };
}

/** Columns an update may change; `id`, `sourceThreadId` and `createdAt` stay as stored. */
export function taskUpdateColumns(task: Task) {
  return {
    projectId: task.projectId,
    title: task.title,
    description: task.description,
    status: task.status,
    isPublic: task.isPublic,
    ...planningColumns(task),
    ...gateColumns(task),
    ...historyColumns(task),
    updatedAt: Date.parse(task.updatedAt),
  };
}

export function taskToRecord(task: Task): InsertTaskRecord {
  return {
    id: task.id,
    ...taskUpdateColumns(task),
    sourceThreadId: task.sourceThreadId ?? null,
    createdAt: Date.parse(task.createdAt),
  };
}
