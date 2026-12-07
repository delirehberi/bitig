/** Attachment metadata and payload files; call every function under the lock. */
import {
  StorageError,
  stripAttachmentData,
  throwIfAborted,
  type Attachment,
  type AttachmentContent,
} from "@bitig/core";
import type { MarkdownContext, Signal } from "../context";
import { decodeAttachmentMeta, encodeAttachmentMeta } from "../format/codec";
import {
  attachmentBlobFilePath,
  attachmentIdFromMetaFileName,
  attachmentMetaFilePath,
  attachmentsDirPath,
} from "../layout";
import { ensureDir, listFileIds, readRecords, type RecordDir } from "../scan";

interface TaskRef {
  readonly projectId: string;
  readonly taskId: string;
}

function attachmentDir({ projectId, taskId }: TaskRef): RecordDir<Attachment> {
  return {
    dir: attachmentsDirPath(projectId, taskId),
    idFromFileName: attachmentIdFromMetaFileName,
    filePath: (id) => attachmentMetaFilePath(projectId, taskId, id),
    decode: (id, text, filePath) => decodeAttachmentMeta(taskId, id, text, filePath),
  };
}

/** Number of attachment metadata files stored for a task. */
export async function countTaskAttachments(ctx: MarkdownContext, ref: TaskRef, signal: Signal): Promise<number> {
  return (await listFileIds(ctx, attachmentDir(ref), signal)).length;
}

/** One task's attachment metadata entries, unsorted. */
export function readTaskAttachments(ctx: MarkdownContext, ref: TaskRef, signal: Signal): Promise<Attachment[]> {
  return readRecords(ctx, attachmentDir(ref), signal);
}

export async function readPayload(
  ctx: MarkdownContext,
  { attachmentId, blobPath }: { attachmentId: string; blobPath: string },
  signal: Signal,
): Promise<Uint8Array> {
  const data = await ctx.fs.readBytes(blobPath, { signal });
  if (data === null) {
    throw new StorageError("corrupt", `Missing attachment binary payload for ${attachmentId}`, {
      location: blobPath,
    });
  }
  return data;
}

/** One task's attachments with binary payloads, unsorted. */
export async function readTaskAttachmentsWithContent(
  ctx: MarkdownContext,
  ref: TaskRef,
  signal: Signal,
): Promise<AttachmentContent[]> {
  const items: AttachmentContent[] = [];
  for (const meta of await readTaskAttachments(ctx, ref, signal)) {
    throwIfAborted(signal);
    const blobPath = attachmentBlobFilePath(ref.projectId, ref.taskId, meta.id);
    const data = await readPayload(ctx, { attachmentId: meta.id, blobPath }, signal);
    items.push({ ...meta, data });
  }
  return items;
}

/** Writes attachments (metadata + binary payload) into their tasks' `.files` directories. */
export async function writeAttachmentsWithContent(
  ctx: MarkdownContext,
  { projectId, attachments }: { projectId: string; attachments: readonly AttachmentContent[] },
  signal: Signal,
): Promise<void> {
  const readyDirs = new Set<string>();
  for (const attachment of attachments) {
    throwIfAborted(signal);
    const dir = attachmentsDirPath(projectId, attachment.taskId);
    if (!readyDirs.has(dir)) {
      await ensureDir(ctx, dir, signal);
      readyDirs.add(dir);
    }
    await ctx.fs.writeBytesAtomic(
      attachmentBlobFilePath(projectId, attachment.taskId, attachment.id),
      attachment.data,
      { signal },
    );
    await ctx.fs.writeTextAtomic(
      attachmentMetaFilePath(projectId, attachment.taskId, attachment.id),
      encodeAttachmentMeta(stripAttachmentData(attachment)),
      { signal },
    );
  }
}
