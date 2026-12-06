import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  IdSchema,
  NotFoundError,
  ValidationError,
  assertTaskDeletable,
  parseOrThrow,
  throwIfAborted,
  type OperationOptions,
} from "@bitig/core";
import { attachmentBlobKey } from "../blob-store";
import { ignoreMissingTable, orgProjectIds, type D1Context } from "../context";
import {
  agentRunChildren,
  attachments,
  checkpoints,
  comments,
  feedbackEntries,
  taskRunProfiles,
  tasks,
} from "../schema";
import { containmentGraph, dropDependencies } from "./graph";
import { findTaskRow } from "./queries";

/**
 * Deletes the task atomically only if no child task was attached concurrently;
 * related rows and R2 blobs are only removed once the task delete succeeds.
 */
async function deleteTaskRow(ctx: D1Context, taskId: string): Promise<void> {
  const deleted = await ctx.db
    .delete(tasks)
    .where(
      and(
        eq(tasks.id, taskId),
        inArray(tasks.projectId, orgProjectIds(ctx)),
        sql`NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id = ${taskId})`,
      ),
    )
    .returning({ id: tasks.id });
  if (deleted.length > 0) return;

  const stillExists = await findTaskRow(ctx, taskId);
  if (!stillExists) throw new NotFoundError("task", taskId);
  assertTaskDeletable(taskId, await containmentGraph(ctx), "deleteTask");
  throw new ValidationError("deleteTask", [
    {
      code: "custom",
      path: ["id"],
      message: `Cannot delete task ${taskId} while it still has child tasks; detach or reparent children first`,
      input: taskId,
    },
  ]);
}

async function deleteTaskRelations(ctx: D1Context, taskId: string): Promise<void> {
  const { db } = ctx;
  await ignoreMissingTable(db.delete(attachments).where(eq(attachments.taskId, taskId)));
  await ignoreMissingTable(db.delete(taskRunProfiles).where(eq(taskRunProfiles.taskId, taskId)));
  await ignoreMissingTable(
    db
      .delete(agentRunChildren)
      .where(or(eq(agentRunChildren.parentTaskId, taskId), eq(agentRunChildren.childTaskId, taskId))),
  );
  await ignoreMissingTable(db.update(feedbackEntries).set({ taskId: null }).where(eq(feedbackEntries.taskId, taskId)));
  await db.delete(comments).where(eq(comments.taskId, taskId));
  await db.delete(checkpoints).where(eq(checkpoints.taskId, taskId));
}

export async function deleteTask(ctx: D1Context, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteTask");
  const existingRow = await findTaskRow(ctx, validId);
  throwIfAborted(opts?.signal);
  if (!existingRow) throw new NotFoundError("task", validId);

  assertTaskDeletable(validId, await containmentGraph(ctx), "deleteTask");
  throwIfAborted(opts?.signal);

  const attachmentRows = await ctx.db
    .select({ id: attachments.id })
    .from(attachments)
    .where(eq(attachments.taskId, validId))
    .all();
  throwIfAborted(opts?.signal);

  await deleteTaskRow(ctx, validId);
  if (attachmentRows.length > 0) {
    await ctx.bucket.delete(attachmentRows.map((row) => attachmentBlobKey(validId, row.id)));
  }
  await deleteTaskRelations(ctx, validId);
  await dropDependencies(ctx, new Set([validId]));
  throwIfAborted(opts?.signal);
}
