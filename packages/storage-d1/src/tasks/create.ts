import { sql } from "drizzle-orm";
import {
  IdSchema,
  NotFoundError,
  ValidationError,
  assertTaskContainment,
  assertTaskDependencies,
  buildTask,
  cloneTask,
  hasNewDependencies,
  parseOrThrow,
  renumberTask,
  throwIfAborted,
  type CreateTaskInput,
  type OperationOptions,
  type Task,
} from "@bitig/core";
import type { D1Context } from "../context";
import { findProjectRow } from "../projects/repository";
import { tasks } from "../schema";
import { canRetryTaskNumber, containmentGraph, dependencyGraph, nextTaskNumber } from "./graph";
import { taskToRecord, taskUpdateColumns } from "./records";
import { userIdentity } from "./touch";

function jsonText(value: readonly unknown[] | null): string | null {
  return value ? JSON.stringify(value) : null;
}

/** Inserts a child task only while its project and parent still exist; returns the changed row count. */
async function insertChildTask(ctx: D1Context, task: Task): Promise<number> {
  const row = {
    ...taskUpdateColumns(task),
    id: task.id,
    sourceThreadId: task.sourceThreadId ?? null,
    createdAt: Date.parse(task.createdAt),
  };
  const result = await ctx.db.run(sql`
    INSERT INTO tasks (
      id, project_id, parent_id, title, description, status, is_public,
      due_date, priority, labels, "order", checklist, needs_human,
      pending_approval, depends_on, run_notification_level, number, started_at, completed_at,
      created_by, started_by, completed_by, updated_by, activity,
      source_thread_id, role_id,
      created_at, updated_at
    )
    SELECT
      ${row.id}, ${row.projectId}, ${task.parentId}, ${row.title}, ${row.description}, ${row.status}, ${row.isPublic ? 1 : 0},
      ${row.dueDate}, ${row.priority}, ${jsonText(row.labels)}, ${row.order}, ${jsonText(row.checklist)}, ${row.needsHuman},
      ${row.pendingApproval ? 1 : null}, ${jsonText(row.dependsOn)}, ${row.runNotificationLevel}, ${row.number}, ${row.startedAt}, ${row.completedAt},
      ${row.createdBy}, ${row.startedBy}, ${row.completedBy}, ${row.updatedBy}, ${jsonText(row.activity)},
      ${row.sourceThreadId}, ${row.roleId},
      ${row.createdAt}, ${row.updatedAt}
    WHERE EXISTS (
      SELECT 1 FROM projects pr
      WHERE pr.id = ${task.projectId} AND pr.org_id = ${ctx.orgId}
    )
    AND EXISTS (
      SELECT 1 FROM tasks p
      WHERE p.id = ${task.parentId} AND p.project_id = ${task.projectId}
    )
  `);
  return result.meta.changes;
}

async function rejectChildInsert(ctx: D1Context, task: Task): Promise<never> {
  const currentProject = await findProjectRow(ctx, task.projectId);
  if (!currentProject) throw new NotFoundError("project", task.projectId);
  assertTaskContainment(task, await containmentGraph(ctx), "saveTask");
  throw new ValidationError("saveTask", [
    {
      code: "custom",
      path: ["parentId"],
      message: `Parent task ${String(task.parentId)} is no longer valid in project ${task.projectId}`,
      input: task.parentId,
    },
  ]);
}

async function insertTask(ctx: D1Context, task: Task): Promise<void> {
  if (task.parentId === undefined) {
    await ctx.db.insert(tasks).values(taskToRecord(task));
    return;
  }
  if ((await insertChildTask(ctx, task)) === 0) await rejectChildInsert(ctx, task);
}

async function insertWithNumberRetry(ctx: D1Context, draft: Task, opts?: OperationOptions): Promise<Task> {
  let task = draft;
  for (let attempt = 0; ; attempt++) {
    try {
      await insertTask(ctx, task);
      return task;
    } catch (err) {
      if (!canRetryTaskNumber(err, attempt)) throw err;
      throwIfAborted(opts?.signal);
      task = renumberTask(task, await nextTaskNumber(ctx, task.projectId));
      throwIfAborted(opts?.signal);
    }
  }
}

async function assertNewTaskAllowed(ctx: D1Context, task: Task, opts?: OperationOptions): Promise<void> {
  const projectRow = await findProjectRow(ctx, task.projectId);
  throwIfAborted(opts?.signal);
  if (!projectRow) throw new NotFoundError("project", task.projectId);
  if (task.parentId !== undefined) {
    assertTaskContainment(task, await containmentGraph(ctx), "saveTask");
    throwIfAborted(opts?.signal);
  }
  if (hasNewDependencies(undefined, task)) {
    assertTaskDependencies(task, await dependencyGraph(ctx), "saveTask");
    throwIfAborted(opts?.signal);
  }
}

export async function saveTask(ctx: D1Context, input: CreateTaskInput, opts?: OperationOptions): Promise<Task> {
  throwIfAborted(opts?.signal);
  const projectId = parseOrThrow(IdSchema, input.projectId, "saveTask");
  const draft = buildTask({
    input: input,
    deps: ctx.deps,
    number: await nextTaskNumber(ctx, projectId),
    actor: opts?.actor,
    user: userIdentity(opts),
  });
  await assertNewTaskAllowed(ctx, draft, opts);
  const task = await insertWithNumberRetry(ctx, draft, opts);
  throwIfAborted(opts?.signal);
  return cloneTask(task);
}
