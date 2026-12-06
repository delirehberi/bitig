import { and, eq, inArray } from "drizzle-orm";
import {
  IdSchema,
  NotFoundError,
  assertTaskAttachmentQuota,
  buildAttachment,
  cloneAttachment,
  compareAttachments,
  parseOrThrow,
  stripAttachmentData,
  throwIfAborted,
  type Attachment,
  type AttachmentContent,
  type CreateAttachmentInput,
  type OperationOptions,
} from "@bitig/core";
import { attachmentBlobKey } from "./blob-store";
import { orgTaskIds, type D1Context } from "./context";
import { attachments, type AttachmentRecord, type InsertAttachmentRecord } from "./schema";
import { findTaskRow } from "./tasks/queries";
import { saveTouchedTask, touchedTask } from "./tasks/touch";

function recordToAttachment(row: AttachmentRecord): Attachment {
  const attachment: Attachment = {
    id: row.id,
    taskId: row.taskId,
    name: row.name,
    mimeType: row.mimeType,
    size: row.size,
    createdAt: new Date(row.createdAt).toISOString(),
  };
  if (row.createdBy !== null) {
    attachment.createdBy = row.createdBy;
  }
  return attachment;
}

function attachmentToRecord(attachment: Attachment): InsertAttachmentRecord {
  return {
    id: attachment.id,
    taskId: attachment.taskId,
    name: attachment.name,
    mimeType: attachment.mimeType,
    size: attachment.size,
    createdAt: Date.parse(attachment.createdAt),
    createdBy: attachment.createdBy ?? null,
  };
}

export async function getAttachments(ctx: D1Context, taskId: string, opts?: OperationOptions): Promise<Attachment[]> {
  throwIfAborted(opts?.signal);
  const validTaskId = parseOrThrow(IdSchema, taskId, "getAttachments");
  const rows = await ctx.db
    .select()
    .from(attachments)
    .where(and(eq(attachments.taskId, validTaskId), inArray(attachments.taskId, orgTaskIds(ctx))))
    .all();
  throwIfAborted(opts?.signal);
  return rows.map(recordToAttachment).sort(compareAttachments).map(cloneAttachment);
}

export async function getAttachment(
  ctx: D1Context,
  id: string,
  opts?: OperationOptions,
): Promise<AttachmentContent | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getAttachment");
  const row = await ctx.db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, validId), inArray(attachments.taskId, orgTaskIds(ctx))))
    .get();
  throwIfAborted(opts?.signal);
  if (!row) return null;
  const attachment = recordToAttachment(row);
  const blob = await ctx.bucket.get(attachmentBlobKey(attachment.taskId, attachment.id));
  throwIfAborted(opts?.signal);
  const data = blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array(0);
  throwIfAborted(opts?.signal);
  return {
    ...cloneAttachment(attachment),
    data,
  };
}

export async function addAttachment(
  ctx: D1Context,
  input: CreateAttachmentInput,
  opts?: OperationOptions,
): Promise<Attachment> {
  throwIfAborted(opts?.signal);
  const content = buildAttachment(input, ctx.deps, opts?.actor);
  const taskRow = await findTaskRow(ctx, content.taskId);
  throwIfAborted(opts?.signal);
  if (!taskRow) throw new NotFoundError("task", content.taskId);

  const existingRows = await ctx.db.select().from(attachments).where(eq(attachments.taskId, content.taskId)).all();
  throwIfAborted(opts?.signal);
  assertTaskAttachmentQuota(existingRows.map(recordToAttachment), content.size);

  const meta = stripAttachmentData(content);
  await ctx.bucket.put(attachmentBlobKey(meta.taskId, meta.id), content.data, {
    httpMetadata: { contentType: meta.mimeType },
  });
  await ctx.db.insert(attachments).values(attachmentToRecord(meta));

  await saveTouchedTask(ctx, touchedTask(ctx, taskRow, opts));
  throwIfAborted(opts?.signal);
  return cloneAttachment(meta);
}

export async function deleteAttachment(ctx: D1Context, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteAttachment");
  const deleted = await ctx.db
    .delete(attachments)
    .where(and(eq(attachments.id, validId), inArray(attachments.taskId, orgTaskIds(ctx))))
    .returning({ id: attachments.id, taskId: attachments.taskId });
  throwIfAborted(opts?.signal);
  const removed = deleted[0];
  if (!removed) throw new NotFoundError("attachment", validId);
  await ctx.bucket.delete(attachmentBlobKey(removed.taskId, removed.id));
  throwIfAborted(opts?.signal);
}
