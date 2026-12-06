import {
  extractCommentAttachmentReferences,
  formatT3CommentAttachmentContext,
  type StorageProvider,
  type T3CommentAttachmentInfo,
} from "@bitig/core";

export async function resolveCommentAttachments(
  storage: StorageProvider,
  taskId: string,
  body: string,
): Promise<T3CommentAttachmentInfo[]> {
  const refs = extractCommentAttachmentReferences(body);
  if (refs.length === 0) return [];
  try {
    const taskAttachments = await storage.getAttachments(taskId);
    const byId = new Map(taskAttachments.map((att) => [att.id, att]));
    return refs.map((ref) => byId.get(ref.id) ?? ref);
  } catch {
    return refs;
  }
}

/** Builds the follow-up prompt a T3 agent receives for a new comment on its task. */
export function buildT3CommentPrompt(input: {
  taskLabel: string;
  author: string;
  body: string;
  attachments?: readonly T3CommentAttachmentInfo[] | undefined;
}): string {
  const attachmentContext = formatT3CommentAttachmentContext(input.body, input.attachments);
  const base = `New comment on ${input.taskLabel} from ${input.author}:\n\n${input.body}`;
  return attachmentContext ? `${base}\n\n${attachmentContext}` : base;
}
