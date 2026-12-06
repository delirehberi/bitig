import type { CreateTaskInput, Task, TaskActivityEntry } from "../types";
import type { RuntimeDeps } from "../../runtime/ids";
import type { ActorUserContext } from "./task-activity";
import { parseOrThrow } from "../errors";
import { CreateTaskInputSchema, TaskActorSchema, TaskSchema } from "../schemas";
import { toTimestamp } from "../../runtime/ids";
import { withUserFields } from "./task-activity";
import { assembleTask } from "./task-fields";
import { stampChecklistOnCreate } from "./task-checklist";

interface BuildTaskOptions {
  readonly input: CreateTaskInput;
  readonly deps: RuntimeDeps;
  readonly number: number;
  readonly actor?: string | undefined;
  readonly user?: ActorUserContext | undefined;
}
/** `number` comes from `nextTaskNumber` over the target project's tasks. */
export function buildTask({ input, deps, number, actor, user }: BuildTaskOptions): Task {
  const parsed = parseOrThrow(CreateTaskInputSchema, input, "saveTask");
  const validActor = actor === undefined ? undefined : parseOrThrow(TaskActorSchema, actor, "saveTask actor");
  const now = toTimestamp(deps.clock());
  const isStarted = parsed.status === "in_progress" || parsed.status === "done";
  const isCompleted = parsed.status === "done";
  const startedAt = isStarted ? now : undefined;
  const completedAt = isCompleted ? now : undefined;
  const activity = creationActivity(validActor, now, parsed.status, user);
  const task = assembleTask(
    {
      id: deps.generateId(),
      projectId: parsed.projectId,
      title: parsed.title,
      description: parsed.description,
      status: parsed.status,
      isPublic: parsed.isPublic,
      createdAt: now,
      updatedAt: now,
    },
    {
      parentId: parsed.parentId,
      startedAt,
      completedAt,
      createdBy: validActor,
      startedBy: isStarted ? validActor : undefined,
      completedBy: isCompleted ? validActor : undefined,
      updatedBy: validActor,
      activity,
      dueDate: parsed.dueDate,
      priority: parsed.priority,
      labels: parsed.labels,
      order: parsed.order,
      checklist: stampChecklistOnCreate(parsed.checklist, now),
      needsHuman: parsed.needsHuman,
      pendingApproval: parsed.pendingApproval,
      dependsOn: parsed.dependsOn,
      number,
      runNotificationLevel: parsed.runNotificationLevel,
      sourceThreadId: parsed.sourceThreadId,
      roleId: parsed.roleId,
    },
  );
  return parseOrThrow(TaskSchema, task, "saveTask result");
}

function creationActivity(
  actor: string | undefined,
  timestamp: string,
  toStatus: Task["status"],
  user?: ActorUserContext,
): TaskActivityEntry[] | undefined {
  if (actor === undefined) return undefined;
  return [withUserFields({ action: "created", actor, timestamp, toStatus }, user)];
}
