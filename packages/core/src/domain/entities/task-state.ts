import type { Task } from "../types";
import type { ActorUserContext } from "./task-activity";
import { parseOrThrow } from "../errors";
import { TaskActorSchema, TaskSchema } from "../schemas";
import { nextUpdatedAt } from "./common";
import { assembleTask } from "./task-fields";
import { appendActivity } from "./task-activity";
import { cloneTask } from "./task-copies";
import { COMPLETED_TASK_STATUS } from "../constants";

interface CompleteTaskEntityOptions {
  readonly task: Task;
  readonly now: Date;
  readonly actor?: string | undefined;
  readonly overrideBlockedBy?: readonly string[] | undefined;
  readonly user?: ActorUserContext | undefined;
}
/** Records work that touched a task without changing one of its editable fields. */
export function touchTaskEntity(task: Task, now: Date, actor?: string, user?: ActorUserContext): Task {
  const validActor = actor === undefined ? undefined : parseOrThrow(TaskActorSchema, actor, "touchTask actor");
  const updatedAt = nextUpdatedAt(task.updatedAt, now);
  return parseOrThrow(
    TaskSchema,
    assembleTask(
      {
        id: task.id,
        projectId: task.projectId,
        title: task.title,
        description: task.description,
        status: task.status,
        isPublic: task.isPublic,
        createdAt: task.createdAt,
        updatedAt,
      },
      {
        parentId: task.parentId,
        startedAt: task.startedAt,
        completedAt: task.completedAt,
        createdBy: task.createdBy,
        startedBy: task.startedBy,
        completedBy: task.completedBy,
        updatedBy: validActor,
        activity: appendActivity({
          task: task,
          nextStatus: task.status,
          actor: validActor,
          timestamp: updatedAt,
          overrideBlockedBy: undefined,
          user: user,
        }),
        dueDate: task.dueDate,
        priority: task.priority,
        labels: task.labels,
        order: task.order,
        checklist: task.checklist,
        needsHuman: task.needsHuman,
        pendingApproval: task.pendingApproval,
        dependsOn: task.dependsOn,
        number: task.number,
        commentCount: task.commentCount,
        attachmentCount: task.attachmentCount,
        runNotificationLevel: task.runNotificationLevel,
        sourceThreadId: task.sourceThreadId,
        roleId: task.roleId,
      },
    ),
    "touchTask result",
  );
}

/** The task with a new number, e.g. after moving it to another project. */
export function renumberTask(task: Task, number: number): Task {
  return { ...cloneTask(task), number };
}

/**
 * Marks a task done. Idempotent: an already-done task is returned unchanged
 * (same `updatedAt`), so repeated MCP calls don't churn timestamps.
 */
export function completeTaskEntity({ task, now, actor, overrideBlockedBy, user }: CompleteTaskEntityOptions): Task {
  const validActor = actor === undefined ? undefined : parseOrThrow(TaskActorSchema, actor, "completeTask actor");
  if (task.status === COMPLETED_TASK_STATUS) return task;
  const updatedAt = nextUpdatedAt(task.updatedAt, now);
  const activity = appendActivity({
    task: task,
    nextStatus: COMPLETED_TASK_STATUS,
    actor: validActor,
    timestamp: updatedAt,
    overrideBlockedBy: overrideBlockedBy,
    user: user,
  });
  const next = assembleTask(
    {
      id: task.id,
      projectId: task.projectId,
      title: task.title,
      description: task.description,
      status: COMPLETED_TASK_STATUS,
      isPublic: task.isPublic,
      createdAt: task.createdAt,
      updatedAt,
    },
    {
      parentId: task.parentId,
      startedAt: task.startedAt,
      completedAt: updatedAt,
      createdBy: task.createdBy,
      startedBy: task.startedBy,
      completedBy: validActor,
      updatedBy: validActor,
      activity,
      dueDate: task.dueDate,
      priority: task.priority,
      labels: task.labels,
      order: task.order,
      checklist: task.checklist,
      needsHuman: task.needsHuman,
      pendingApproval: task.pendingApproval,
      dependsOn: task.dependsOn,
      number: task.number,
      commentCount: task.commentCount,
      attachmentCount: task.attachmentCount,
      runNotificationLevel: task.runNotificationLevel,
      sourceThreadId: task.sourceThreadId,
      roleId: task.roleId,
    },
  );
  return parseOrThrow(TaskSchema, next, "completeTask result");
}
