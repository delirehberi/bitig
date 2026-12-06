import {
  IdSchema,
  NotFoundError,
  assertTaskAttachmentQuota,
  buildAttachment,
  cloneAttachment,
  cloneAttachmentContent,
  compareAttachments,
  parseOrThrow,
  stripAttachmentData,
  throwIfAborted,
  touchTaskEntity,
  type Attachment,
  type AttachmentContent,
  type CreateAttachmentInput,
  type OperationOptions,
} from "@bitig/core";
import { locked, userIdentity, type MarkdownContext, type Signal } from "../context";
import { decodeAttachmentMeta, encodeTask } from "../format/codec";
import { attachmentBlobFilePath, attachmentMetaFilePath, taskIdFromAttachmentsDirName } from "../layout";
import { findInTaskDirs } from "../scan";
import { locateTask, requireTask } from "../tasks/locate";
import { readPayload, readTaskAttachments, writeAttachmentsWithContent } from "./files";

interface AttachmentLocation {
  readonly taskId: string;
  readonly metaPath: string;
  readonly blobPath: string;
}

/** Paths of the attachment's metadata and binary files, or `null` if no task has it; call under the lock. */
function locateAttachment(
  ctx: MarkdownContext,
  attachmentId: string,
  signal: Signal,
): Promise<AttachmentLocation | null> {
  const match = async (projectId: string, taskId: string) => {
    const metaPath = attachmentMetaFilePath(projectId, taskId, attachmentId);
    if (!(await ctx.fs.fileExists(metaPath, { signal }))) return null;
    return { taskId, metaPath, blobPath: attachmentBlobFilePath(projectId, taskId, attachmentId) };
  };
  return findInTaskDirs(ctx, { taskIdFromDirName: taskIdFromAttachmentsDirName, match }, signal);
}

export async function getAttachments(
  ctx: MarkdownContext,
  taskId: string,
  opts?: OperationOptions,
): Promise<Attachment[]> {
  throwIfAborted(opts?.signal);
  const validTaskId = parseOrThrow(IdSchema, taskId, "getAttachments");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateTask(ctx, validTaskId, opts?.signal);
    if (found === null) return [];
    const ref = { projectId: found.projectId, taskId: validTaskId };
    const attachments = await readTaskAttachments(ctx, ref, opts?.signal);
    return attachments.sort(compareAttachments).map(cloneAttachment);
  });
}

export async function getAttachment(
  ctx: MarkdownContext,
  id: string,
  opts?: OperationOptions,
): Promise<AttachmentContent | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getAttachment");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateAttachment(ctx, validId, opts?.signal);
    if (found === null) return null;
    const metaText = await ctx.fs.readText(found.metaPath, { signal: opts?.signal });
    if (metaText === null) return null;
    const meta = decodeAttachmentMeta(found.taskId, validId, metaText, found.metaPath);
    const data = await readPayload(ctx, { attachmentId: validId, blobPath: found.blobPath }, opts?.signal);
    return cloneAttachmentContent({ ...meta, data });
  });
}

export async function addAttachment(
  ctx: MarkdownContext,
  input: CreateAttachmentInput,
  opts?: OperationOptions,
): Promise<Attachment> {
  throwIfAborted(opts?.signal);
  const attachment = buildAttachment(input, ctx.deps, opts?.actor);

  return locked(ctx, opts?.signal, async () => {
    const { location, task } = await requireTask(ctx, attachment.taskId, opts?.signal);
    const ref = { projectId: location.projectId, taskId: attachment.taskId };
    const existing = await readTaskAttachments(ctx, ref, opts?.signal);
    assertTaskAttachmentQuota(existing, attachment.size, "addAttachment");

    const touched = touchTaskEntity(task, ctx.deps.clock(), opts?.actor, userIdentity(opts));
    const written = { projectId: location.projectId, attachments: [attachment] };
    await writeAttachmentsWithContent(ctx, written, opts?.signal);
    await ctx.fs.writeTextAtomic(location.filePath, encodeTask(touched), { signal: opts?.signal });
    return stripAttachmentData(attachment);
  });
}

export async function deleteAttachment(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteAttachment");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateAttachment(ctx, validId, opts?.signal);
    if (found === null) throw new NotFoundError("attachment", validId);
    await ctx.fs.removeFile(found.metaPath, { signal: opts?.signal });
    await ctx.fs.removeFile(found.blobPath, { signal: opts?.signal });
  });
}
