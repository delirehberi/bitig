import { and, eq, inArray, isNotNull, max } from "drizzle-orm";
import type { ContainmentNode, DependencyNode } from "@bitig/core";
import { orgProjectIds, type D1Context, type D1ReadContext } from "../context";
import { tasks } from "../schema";

/** Every task's ID, projectId, and parentId in this organisation, for containment validation. */
export async function containmentGraph(ctx: D1ReadContext): Promise<ContainmentNode[]> {
  const rows = await ctx.db
    .select({ id: tasks.id, projectId: tasks.projectId, parentId: tasks.parentId })
    .from(tasks)
    .where(inArray(tasks.projectId, orgProjectIds(ctx)))
    .all();
  return rows.map((row) =>
    row.parentId === null
      ? { id: row.id, projectId: row.projectId }
      : { id: row.id, projectId: row.projectId, parentId: row.parentId },
  );
}

/** Every task's ID and dependencies in this organisation, for `assertTaskDependencies`. */
export async function dependencyGraph(ctx: D1ReadContext): Promise<DependencyNode[]> {
  const rows = await ctx.db
    .select({ id: tasks.id, dependsOn: tasks.dependsOn })
    .from(tasks)
    .where(inArray(tasks.projectId, orgProjectIds(ctx)))
    .all();
  return rows.map((row) => (row.dependsOn === null ? { id: row.id } : { id: row.id, dependsOn: row.dependsOn }));
}

/** Removes `removedIds` from every remaining task's `dependsOn` in this organisation, leaving `updated_at` as it is. */
export async function dropDependencies(ctx: D1Context, removedIds: ReadonlySet<string>): Promise<void> {
  const rows = await ctx.db
    .select({ id: tasks.id, dependsOn: tasks.dependsOn })
    .from(tasks)
    .where(and(isNotNull(tasks.dependsOn), inArray(tasks.projectId, orgProjectIds(ctx))))
    .all();
  for (const row of rows) {
    const dependsOn = row.dependsOn ?? [];
    if (!dependsOn.some((id) => removedIds.has(id))) continue;
    const kept = dependsOn.filter((id) => !removedIds.has(id));
    await ctx.db
      .update(tasks)
      .set({ dependsOn: kept.length > 0 ? kept : null })
      .where(eq(tasks.id, row.id));
  }
}

const TASK_NUMBER_CONFLICT_MAX_RETRIES = 5;

export async function nextTaskNumber(ctx: D1ReadContext, projectId: string): Promise<number> {
  const row = await ctx.db
    .select({ highest: max(tasks.number) })
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .get();
  return (row?.highest ?? 0) + 1;
}

function isTaskNumberConflict(err: unknown): boolean {
  for (let current: unknown = err, depth = 0; current instanceof Error && depth < 5; current = current.cause, depth++) {
    const msg = current.message;
    if (
      msg.includes("UNIQUE constraint failed: tasks.project_id, tasks.number") ||
      msg.includes("tasks_project_number_idx")
    ) {
      return true;
    }
  }
  return false;
}

/** Whether a failed write lost the race for a task number and has attempts left. */
export function canRetryTaskNumber(err: unknown, attempt: number): boolean {
  return attempt < TASK_NUMBER_CONFLICT_MAX_RETRIES && isTaskNumberConflict(err);
}
