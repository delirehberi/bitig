import type { Task, UpdateTaskInput, ParsedUpdateTaskInput } from "../types";
import type { ActorUserContext } from "./task-activity";
import { parseOrThrow } from "../errors";
import { UpdateTaskInputSchema, TaskActorSchema, TaskSchema } from "../schemas";
import { nextUpdatedAt, resolveClearable } from "./common";
import { DEFAULT_TASK_STATUS } from "../constants";
import { resolveTaskLifecycleTimestamps, resolveTaskLifecycleActors } from "./task-lifecycle";
import { appendActivity } from "./task-activity";
import { assembleTask, patchedTaskBase } from "./task-fields";
import { stampChecklistOnUpdate } from "./task-checklist";

interface ApplyTaskPatchOptions {
  readonly task: Task;
  readonly patch: UpdateTaskInput;
  readonly now: Date;
  readonly actor?: string | undefined;
  readonly overrideBlockedBy?: readonly string[] | undefined;
  readonly user?: ActorUserContext | undefined;
}
/**
 * Applies a patch. A task moved to another project keeps its old number here; adapters then give
 * it `nextTaskNumber` of the target project with `renumberTask`.
 */
export function applyTaskPatch({ task, patch, now, actor, overrideBlockedBy, user }: ApplyTaskPatchOptions): Task {
  const parsed = parseOrThrow(UpdateTaskInputSchema, patch, "updateTask");
  const validActor = actor === undefined ? undefined : parseOrThrow(TaskActorSchema, actor, "updateTask actor");
  // Reordering a board only arranges tasks; it is not work on them, so it leaves the
  // last touch (`updatedAt`, `updatedBy`, `activity`) as it was.
  const orderOnly = isOrderOnlyPatch(parsed);
  const updatedAt = orderOnly ? task.updatedAt : nextUpdatedAt(task.updatedAt, now);
  const nextStatus = parsed.pendingApproval === true ? DEFAULT_TASK_STATUS : (parsed.status ?? task.status);
  const { startedAt, completedAt } = resolveTaskLifecycleTimestamps(task, nextStatus, updatedAt);
  const { startedBy, completedBy } = resolveTaskLifecycleActors(task, nextStatus, validActor);
  const activity = orderOnly
    ? task.activity
    : appendActivity({
        task: task,
        nextStatus: nextStatus,
        actor: validActor,
        timestamp: updatedAt,
        overrideBlockedBy: overrideBlockedBy,
        user: user,
      });
  const next = assembleTask(
    {
      ...patchedTaskBase(task, parsed, updatedAt),
      status: nextStatus,
    },
    {
      parentId: resolveClearable(task.parentId, parsed.parentId),
      startedAt,
      completedAt,
      createdBy: task.createdBy,
      startedBy,
      completedBy,
      updatedBy: orderOnly ? task.updatedBy : validActor,
      activity,
      dueDate: resolveClearable(task.dueDate, parsed.dueDate),
      priority: resolveClearable(task.priority, parsed.priority),
      labels: resolveClearable(task.labels, parsed.labels),
      order: resolveClearable(task.order, parsed.order),
      checklist: stampChecklistOnUpdate(task.checklist, parsed.checklist, updatedAt),
      needsHuman: resolveClearable(task.needsHuman, parsed.needsHuman),
      pendingApproval: resolveClearable(task.pendingApproval, parsed.pendingApproval),
      dependsOn: resolveClearable(task.dependsOn, parsed.dependsOn),
      number: task.number,
      commentCount: task.commentCount,
      attachmentCount: task.attachmentCount,
      runNotificationLevel: resolveClearable(task.runNotificationLevel, parsed.runNotificationLevel),
      sourceThreadId: task.sourceThreadId,
      roleId: resolveClearable(task.roleId, parsed.roleId),
    },
  );
  return parseOrThrow(TaskSchema, next, "updateTask result");
}

/** Whether a patch changes only `order`, as a board reorder does. */
function isOrderOnlyPatch(patch: ParsedUpdateTaskInput): boolean {
  return (
    patch.order !== undefined && Object.entries(patch).every(([key, value]) => key === "order" || value === undefined)
  );
}
