import type {
  Task,
  TaskActivityEntry,
  TaskPriority,
  ChecklistItem,
  RunNotificationLevel,
  ParsedUpdateTaskInput,
} from "../types";
import { TASK_ACTIVITY_MAX_ITEMS } from "../constants";

type TaskRequiredFields = Omit<
  Task,
  | "parentId"
  | "startedAt"
  | "completedAt"
  | "createdBy"
  | "startedBy"
  | "completedBy"
  | "updatedBy"
  | "activity"
  | "dueDate"
  | "priority"
  | "labels"
  | "order"
  | "checklist"
  | "needsHuman"
  | "pendingApproval"
  | "dependsOn"
  | "number"
  | "commentCount"
  | "attachmentCount"
  | "runNotificationLevel"
  | "sourceThreadId"
  | "roleId"
>;

interface TaskOptionalValues {
  readonly parentId: string | undefined;
  readonly startedAt: string | undefined;
  readonly completedAt: string | undefined;
  readonly createdBy: string | undefined;
  readonly startedBy: string | undefined;
  readonly completedBy: string | undefined;
  readonly updatedBy: string | undefined;
  readonly activity: readonly TaskActivityEntry[] | undefined;
  readonly dueDate: string | undefined;
  readonly priority: TaskPriority | undefined;
  readonly labels: readonly string[] | undefined;
  readonly order: number | undefined;
  readonly checklist: readonly ChecklistItem[] | undefined;
  readonly needsHuman: string | undefined;
  readonly pendingApproval: true | undefined;
  readonly dependsOn: readonly string[] | undefined;
  readonly number: number | undefined;
  readonly commentCount?: number | undefined;
  readonly attachmentCount?: number | undefined;
  readonly runNotificationLevel?: RunNotificationLevel | undefined;
  readonly sourceThreadId?: string | undefined;
  readonly roleId?: string | undefined;
}

export function patchedTaskBase(task: Task, patch: ParsedUpdateTaskInput, updatedAt: string): TaskRequiredFields {
  return {
    id: task.id,
    projectId: patch.projectId ?? task.projectId,
    title: patch.title ?? task.title,
    description: patch.description ?? task.description,
    status: task.status,
    isPublic: patch.isPublic ?? task.isPublic,
    createdAt: task.createdAt,
    updatedAt,
  };
}

/** Builds a task that omits unset optional fields (exactOptionalPropertyTypes). */
export function assembleTask(base: TaskRequiredFields, optional: TaskOptionalValues): Task {
  const task: Task = { ...base };
  assignDefined(task, "parentId", optional.parentId);
  assignDefined(task, "startedAt", optional.startedAt);
  assignDefined(task, "completedAt", optional.completedAt);
  assignDefined(task, "createdBy", optional.createdBy);
  assignDefined(task, "startedBy", optional.startedBy);
  assignDefined(task, "completedBy", optional.completedBy);
  assignDefined(task, "updatedBy", optional.updatedBy);
  assignDefined(task, "dueDate", optional.dueDate);
  assignDefined(task, "priority", optional.priority);
  assignDefined(task, "order", optional.order);
  assignDefined(task, "needsHuman", optional.needsHuman);
  assignDefined(task, "pendingApproval", optional.pendingApproval);
  assignDefined(task, "number", optional.number);
  assignDefined(task, "runNotificationLevel", optional.runNotificationLevel);
  assignDefined(task, "sourceThreadId", optional.sourceThreadId);
  assignDefined(task, "roleId", optional.roleId);
  assignCollections(task, optional);
  assignPositiveCount(task, "commentCount", optional.commentCount);
  assignPositiveCount(task, "attachmentCount", optional.attachmentCount);
  return task;
}

function assignDefined<Key extends keyof Task>(task: Task, key: Key, value: Task[Key] | undefined): void {
  if (value !== undefined) task[key] = value;
}

function assignPositiveCount(task: Task, key: "commentCount" | "attachmentCount", value: number | undefined): void {
  if (value !== undefined && value > 0) task[key] = value;
}

function assignCollections(task: Task, optional: TaskOptionalValues): void {
  if (optional.activity !== undefined && optional.activity.length > 0) {
    task.activity = optional.activity.slice(-TASK_ACTIVITY_MAX_ITEMS).map((entry) => ({ ...entry }));
  }
  if (optional.labels !== undefined) task.labels = [...optional.labels];
  // An empty checklist is the same as none, so every adapter stores it the same way.
  if (optional.checklist !== undefined && optional.checklist.length > 0) {
    task.checklist = optional.checklist.map((item) => ({ ...item }));
  }
  // An empty list is the same as none, like the checklist.
  if (optional.dependsOn !== undefined && optional.dependsOn.length > 0) {
    task.dependsOn = [...optional.dependsOn];
  }
}
