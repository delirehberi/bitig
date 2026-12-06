import { and, count, eq, inArray } from "drizzle-orm";
import {
  IdSchema,
  TaskFilterSchema,
  compareTasks,
  parseOrThrow,
  throwIfAborted,
  withTaskAttachmentCount,
  withTaskCommentCount,
  type OperationOptions,
  type Task,
  type TaskFilter,
} from "@bitig/core";
import { orgProjectIds, type D1Context, type orgTaskIds } from "../context";
import { attachments, comments, tasks, type TaskRecord } from "../schema";
import { recordToTask } from "./records";

export function findTaskRow(ctx: D1Context, taskId: string): Promise<TaskRecord | undefined> {
  return ctx.db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), inArray(tasks.projectId, orgProjectIds(ctx))))
    .get();
}

type CountedTable = typeof comments | typeof attachments;

async function countFor(ctx: D1Context, table: CountedTable, taskId: string): Promise<number> {
  const row = await ctx.db.select({ total: count() }).from(table).where(eq(table.taskId, taskId)).get();
  return row?.total ?? 0;
}

export async function withStoredCounts(ctx: D1Context, task: Task, opts?: OperationOptions): Promise<Task> {
  const total = await countFor(ctx, comments, task.id);
  const attachmentTotal = await countFor(ctx, attachments, task.id);
  throwIfAborted(opts?.signal);
  return withTaskAttachmentCount(withTaskCommentCount(task, total), attachmentTotal);
}

async function countsByTaskId(
  ctx: D1Context,
  table: CountedTable,
  taskIds: ReturnType<typeof orgTaskIds>,
): Promise<Map<string, number>> {
  const rows = await ctx.db
    .select({ taskId: table.taskId, total: count() })
    .from(table)
    .where(inArray(table.taskId, taskIds))
    .groupBy(table.taskId)
    .all();
  return new Map(rows.map((entry) => [entry.taskId, entry.total]));
}

export async function getTasks(ctx: D1Context, filter?: TaskFilter, opts?: OperationOptions): Promise<Task[]> {
  throwIfAborted(opts?.signal);
  const parsedFilter = filter === undefined ? undefined : parseOrThrow(TaskFilterSchema, filter, "getTasks");
  const projectId = parsedFilter?.projectId;
  const scope =
    projectId === undefined
      ? inArray(tasks.projectId, orgProjectIds(ctx))
      : and(eq(tasks.projectId, projectId), inArray(tasks.projectId, orgProjectIds(ctx)));

  const rows = await ctx.db.select().from(tasks).where(scope).all();
  throwIfAborted(opts?.signal);
  const taskIds = ctx.db.select({ id: tasks.id }).from(tasks).where(scope);
  const empty = new Map<string, number>();
  const commentCounts = rows.length === 0 ? empty : await countsByTaskId(ctx, comments, taskIds);
  const attachmentCounts = rows.length === 0 ? empty : await countsByTaskId(ctx, attachments, taskIds);
  throwIfAborted(opts?.signal);
  const result = rows.map((row) =>
    withTaskAttachmentCount(
      withTaskCommentCount(recordToTask(row), commentCounts.get(row.id) ?? 0),
      attachmentCounts.get(row.id) ?? 0,
    ),
  );
  result.sort(compareTasks);
  return result;
}

export async function getTask(ctx: D1Context, id: string, opts?: OperationOptions): Promise<Task | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getTask");
  const row = await findTaskRow(ctx, validId);
  throwIfAborted(opts?.signal);
  if (!row) return null;
  return withStoredCounts(ctx, recordToTask(row), opts);
}
