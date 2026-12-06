import { and, eq, inArray, or } from "drizzle-orm";
import { IdSchema, NotFoundError, parseOrThrow, throwIfAborted, type OperationOptions } from "@bitig/core";
import { attachmentBlobKey } from "../blob-store";
import { ignoreMissingTable, type D1Context } from "../context";
import {
  agentRunChildren,
  agentRuns,
  attachments,
  checkpoints,
  comments,
  feedbackEntries,
  feedbackForms,
  projectRunSettings,
  projects,
  projectT3Threads,
  t3ProjectMappings,
  t3RunRequests,
  taskRunProfiles,
  tasks,
  webhooks,
} from "../schema";
import { dropDependencies } from "../tasks/graph";
import { findProjectRow } from "./repository";

function taskIdsOf(ctx: D1Context, projectId: string) {
  return ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, projectId));
}

async function deleteProjectAttachments(ctx: D1Context, projectId: string): Promise<void> {
  const projectTaskIds = taskIdsOf(ctx, projectId);
  const rows = await ctx.db
    .select({ id: attachments.id, taskId: attachments.taskId })
    .from(attachments)
    .where(inArray(attachments.taskId, projectTaskIds))
    .all();
  await ctx.db.delete(attachments).where(inArray(attachments.taskId, projectTaskIds));
  if (rows.length > 0) {
    await ctx.bucket.delete(rows.map((row) => attachmentBlobKey(row.taskId, row.id)));
  }
}

/** Cloudflare-only tables, which some deployments of the adapter do not have. */
async function deleteProjectT3Rows(ctx: D1Context, projectId: string): Promise<void> {
  const { db } = ctx;
  const ids = taskIdsOf(ctx, projectId);
  await ignoreMissingTable(db.delete(t3RunRequests).where(inArray(t3RunRequests.taskId, ids)));
  await ignoreMissingTable(db.delete(taskRunProfiles).where(inArray(taskRunProfiles.taskId, ids)));
  await ignoreMissingTable(
    db
      .delete(agentRunChildren)
      .where(or(inArray(agentRunChildren.parentTaskId, ids), inArray(agentRunChildren.childTaskId, ids))),
  );
  await ignoreMissingTable(db.delete(agentRuns).where(inArray(agentRuns.taskId, ids)));
  await ignoreMissingTable(db.delete(projectT3Threads).where(eq(projectT3Threads.projectId, projectId)));
  await ignoreMissingTable(db.delete(t3ProjectMappings).where(eq(t3ProjectMappings.projectId, projectId)));
  await ignoreMissingTable(db.delete(projectRunSettings).where(eq(projectRunSettings.projectId, projectId)));
  await ignoreMissingTable(db.delete(feedbackEntries).where(eq(feedbackEntries.projectId, projectId)));
  await ignoreMissingTable(db.delete(feedbackForms).where(eq(feedbackForms.projectId, projectId)));
}

export async function deleteProject(ctx: D1Context, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteProject");
  const existingRow = await findProjectRow(ctx, validId);
  throwIfAborted(opts?.signal);
  if (!existingRow) throw new NotFoundError("project", validId);

  // Explicitly delete cascade to guarantee consistency across all SQLite configurations
  const projectTaskIds = taskIdsOf(ctx, validId);
  const removed = new Set((await projectTaskIds.all()).map((row) => row.id));
  await deleteProjectAttachments(ctx, validId);
  await deleteProjectT3Rows(ctx, validId);
  await ctx.db.delete(comments).where(inArray(comments.taskId, projectTaskIds));
  await ctx.db.delete(checkpoints).where(inArray(checkpoints.taskId, projectTaskIds));
  await ctx.db.delete(tasks).where(eq(tasks.projectId, validId));
  if (removed.size > 0) await dropDependencies(ctx, removed);
  await ctx.db.delete(webhooks).where(eq(webhooks.projectId, validId));
  await ctx.db.delete(projects).where(and(eq(projects.id, validId), eq(projects.orgId, ctx.orgId)));
  throwIfAborted(opts?.signal);
}
