import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import {
  IdSchema,
  NotFoundError,
  ValidationError,
  applyTaskPatch,
  assertTaskContainment,
  assertTaskDependencies,
  assertTaskProjectMoveAllowed,
  completeTaskEntity,
  hasNewDependencies,
  parseOrThrow,
  renumberTask,
  throwIfAborted,
  type OperationOptions,
  type Task,
  type UpdateTaskInput,
} from "@bitig/core";
import { orgProjectIds, type D1Context } from "../context";
import { findProjectRow } from "../projects/repository";
import { tasks } from "../schema";
import { canRetryTaskNumber, containmentGraph, dependencyGraph, nextTaskNumber } from "./graph";
import { findTaskRow, withStoredCounts } from "./queries";
import { activityColumn, recordToTask, taskUpdateColumns } from "./records";
import { userIdentity } from "./touch";

interface TaskChange {
  readonly existing: Task;
  next: Task;
}

const movesProject = ({ existing, next }: TaskChange): boolean => next.projectId !== existing.projectId;
const changesParent = ({ existing, next }: TaskChange): boolean => next.parentId !== existing.parentId;

async function assertHierarchyChange(ctx: D1Context, change: TaskChange, opts?: OperationOptions): Promise<void> {
  const { existing, next } = change;
  if (movesProject(change)) {
    const targetProject = await findProjectRow(ctx, next.projectId);
    throwIfAborted(opts?.signal);
    if (!targetProject) throw new NotFoundError("project", next.projectId);
  }
  if (!movesProject(change) && !changesParent(change)) return;
  const graph = await containmentGraph(ctx);
  throwIfAborted(opts?.signal);
  if (movesProject(change)) {
    assertTaskProjectMoveAllowed(existing, next.projectId, graph, "updateTask");
  }
  assertTaskContainment(next, graph, "updateTask");
}

/** Re-checks the hierarchy rules inside the UPDATE so a concurrent change cannot slip past them. */
function updateConditions(ctx: D1Context, change: TaskChange): SQL[] {
  const { existing, next } = change;
  const taskId = existing.id;
  const conditions: SQL[] = [eq(tasks.id, taskId), inArray(tasks.projectId, orgProjectIds(ctx))];
  if (movesProject(change)) {
    conditions.push(
      eq(tasks.projectId, existing.projectId),
      isNull(tasks.parentId),
      sql`NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id = ${taskId})`,
      sql`EXISTS (SELECT 1 FROM projects pr WHERE pr.id = ${next.projectId} AND pr.org_id = ${ctx.orgId})`,
    );
  }
  if (next.parentId !== undefined && (changesParent(change) || movesProject(change))) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM tasks p WHERE p.id = ${next.parentId} AND p.project_id = ${next.projectId})`,
      sql`NOT EXISTS (
        WITH RECURSIVE anc(id, depth) AS (
          SELECT ${next.parentId}, 0
          UNION ALL
          SELECT t.parent_id, anc.depth + 1
          FROM tasks t
          JOIN anc ON t.id = anc.id
          WHERE t.parent_id IS NOT NULL AND anc.depth < 1000
        )
        SELECT 1 FROM anc WHERE id = ${taskId}
      )`,
    );
  }
  return conditions;
}

async function rejectUpdate(ctx: D1Context, change: TaskChange): Promise<never> {
  const { existing, next } = change;
  const latestRow = await findTaskRow(ctx, existing.id);
  if (!latestRow) throw new NotFoundError("task", existing.id);
  if (movesProject(change)) {
    const targetProject = await findProjectRow(ctx, next.projectId);
    if (!targetProject) throw new NotFoundError("project", next.projectId);
  }
  const latest = recordToTask(latestRow);
  const graph = await containmentGraph(ctx);
  if (movesProject(change)) {
    assertTaskProjectMoveAllowed(latest, next.projectId, graph, "updateTask");
  }
  assertTaskContainment(next, graph, "updateTask");
  throw new ValidationError("updateTask", [
    {
      code: "custom",
      path: ["parentId"],
      message: "Concurrent task hierarchy modification rejected",
      input: next.parentId ?? next.projectId,
    },
  ]);
}

async function writeUpdate(ctx: D1Context, change: TaskChange, conditions: SQL[]): Promise<void> {
  const updated = await ctx.db
    .update(tasks)
    .set(taskUpdateColumns(change.next))
    .where(and(...conditions))
    .returning({ id: tasks.id });
  if (updated.length === 0) await rejectUpdate(ctx, change);
}

async function writeWithNumberRetry(ctx: D1Context, change: TaskChange, opts?: OperationOptions): Promise<void> {
  const conditions = updateConditions(ctx, change);
  for (let attempt = 0; ; attempt++) {
    try {
      await writeUpdate(ctx, change, conditions);
      return;
    } catch (err) {
      if (!movesProject(change) || !canRetryTaskNumber(err, attempt)) throw err;
      throwIfAborted(opts?.signal);
      change.next = renumberTask(change.next, await nextTaskNumber(ctx, change.next.projectId));
      throwIfAborted(opts?.signal);
    }
  }
}

async function requireTask(ctx: D1Context, taskId: string, opts?: OperationOptions): Promise<Task> {
  const row = await findTaskRow(ctx, taskId);
  throwIfAborted(opts?.signal);
  if (!row) throw new NotFoundError("task", taskId);
  return recordToTask(row);
}

export async function updateTask(
  ctx: D1Context,
  { id, patch }: { id: string; patch: UpdateTaskInput },
  opts?: OperationOptions,
): Promise<Task> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateTask");
  const existing = await requireTask(ctx, validId, opts);
  const next = applyTaskPatch({
    task: existing,
    patch: patch,
    now: ctx.deps.clock(),
    actor: opts?.actor,
    overrideBlockedBy: opts?.overrideBlockedBy,
    user: userIdentity(opts),
  });
  const change: TaskChange = { existing, next };

  await assertHierarchyChange(ctx, change, opts);
  if (movesProject(change)) {
    change.next = renumberTask(change.next, await nextTaskNumber(ctx, change.next.projectId));
    throwIfAborted(opts?.signal);
  }
  if (hasNewDependencies(existing, change.next)) {
    assertTaskDependencies(change.next, await dependencyGraph(ctx), "updateTask");
    throwIfAborted(opts?.signal);
  }
  await writeWithNumberRetry(ctx, change, opts);
  throwIfAborted(opts?.signal);
  return withStoredCounts(ctx, change.next, opts);
}

export async function completeTask(ctx: D1Context, id: string, opts?: OperationOptions): Promise<Task> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "completeTask");
  const existing = await requireTask(ctx, validId, opts);
  const next = completeTaskEntity({
    task: existing,
    now: ctx.deps.clock(),
    actor: opts?.actor,
    overrideBlockedBy: opts?.overrideBlockedBy,
    user: userIdentity(opts),
  });

  if (next.status !== existing.status || next.updatedAt !== existing.updatedAt) {
    await ctx.db
      .update(tasks)
      .set({
        status: next.status,
        completedAt: next.completedAt !== undefined ? Date.parse(next.completedAt) : null,
        completedBy: next.completedBy ?? null,
        updatedBy: next.updatedBy ?? null,
        activity: activityColumn(next),
        updatedAt: Date.parse(next.updatedAt),
      })
      .where(eq(tasks.id, validId));
  }
  throwIfAborted(opts?.signal);
  return withStoredCounts(ctx, next, opts);
}
