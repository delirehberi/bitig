import { useRef, useState } from "react";
import {
  ATTACHMENT_MAX_BYTES,
  AttachmentNameSchema,
  type Attachment,
  type StorageProvider,
  type T3ModelSelection,
} from "@bitig/core";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { replyToTaskT3Run } from "../../services/t3";
import { fileToAttachmentInput, formatByteSize } from "./attachment-utils";
import type { StagedAttachmentItem } from "./TaskAttachments";

let nextStagedCommentAttachmentSeq = 0;

async function readValidatedCommentAttachment(file: File): Promise<StagedAttachmentItem> {
  const input = await fileToAttachmentInput(file);
  const nameResult = AttachmentNameSchema.safeParse(input.name);
  if (!nameResult.success) {
    throw new Error(nameResult.error.issues[0]?.message ?? "Invalid attachment name");
  }
  if (input.data.byteLength === 0) {
    throw new Error(`Attachment "${input.name}" is empty`);
  }
  if (input.data.byteLength > ATTACHMENT_MAX_BYTES) {
    throw new Error(
      `Attachment "${input.name}" exceeds maximum size of ${formatByteSize(ATTACHMENT_MAX_BYTES)}`,
    );
  }
  return {
    ...input,
    name: nameResult.data,
    id: `staged-comment-att-${String(++nextStagedCommentAttachmentSeq)}`,
    size: input.data.byteLength,
    createdAt: new Date().toISOString(),
  };
}

async function persistCommentAttachments(
  taskId: string,
  storage: StorageProvider | undefined,
  items: readonly StagedAttachmentItem[],
): Promise<readonly Pick<Attachment, "id" | "name" | "mimeType">[]> {
  if (items.length === 0) return [];
  const uploaded: Pick<Attachment, "id" | "name" | "mimeType">[] = [];
  for (const item of items) {
    if (storage) {
      const created = await storage.addAttachment(
        {
          taskId,
          name: item.name,
          mimeType: item.mimeType,
          data: item.data,
        },
        { actor: "you" },
      );
      dispatchRealtimeEvent({ type: "attachment.created", attachment: created });
      uploaded.push(created);
    } else {
      uploaded.push({ id: item.id, name: item.name, mimeType: item.mimeType });
    }
  }
  return uploaded;
}

export function useStagedCommentAttachments(
  taskId: string,
  storage: StorageProvider | undefined,
  onError: (message: string | null) => void,
) {
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachmentItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isStaging, setIsStaging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function stageFiles(files: Iterable<File>) {
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;
    onError(null);
    setIsStaging(true);
    try {
      const additions: StagedAttachmentItem[] = [];
      for (const file of fileArray) {
        additions.push(await readValidatedCommentAttachment(file));
      }
      setStagedAttachments((prev) => [...prev, ...additions]);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : "Failed to attach file");
    } finally {
      setIsStaging(false);
    }
  }

  function removeStagedAttachment(id: string) {
    setStagedAttachments((prev) => prev.filter((item) => item.id !== id));
  }

  function clearStagedAttachments() {
    setStagedAttachments([]);
  }

  function uploadStagedAttachments() {
    return persistCommentAttachments(taskId, storage, stagedAttachments);
  }

  return {
    stagedAttachments,
    isDragging,
    setIsDragging,
    isStaging,
    fileInputRef,
    stageFiles,
    removeStagedAttachment,
    clearStagedAttachments,
    uploadStagedAttachments,
  };
}

export async function sendTaskT3Reply(
  taskId: string,
  body: string,
  options: { readonly selection?: T3ModelSelection | undefined; readonly freshSession?: boolean | undefined } = {},
): Promise<void> {
  const result = await replyToTaskT3Run(taskId, {
    body,
    ...(options.selection ? { modelSelection: options.selection } : {}),
    ...(options.freshSession ? { freshSession: true } : {}),
  });
  if (result.switchComment) {
    dispatchRealtimeEvent({ type: "comment.created", comment: result.switchComment });
  }
  dispatchRealtimeEvent({ type: "comment.created", comment: result.comment });
  dispatchRealtimeEvent({ type: "agent_run.updated", run: result.run });
}
