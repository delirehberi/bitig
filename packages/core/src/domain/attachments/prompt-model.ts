import type { OperationOptions } from "../../storage/provider";

export interface CommentAttachmentReference {
  readonly id: string;
  readonly name?: string | undefined;
}

export interface PromptAttachmentInfo {
  readonly id: string;
  readonly name?: string | undefined;
  readonly mimeType?: string | undefined;
  readonly size?: number | undefined;
}

/** Backwards-compatible alias for `PromptAttachmentInfo` (#BIT-170, #BIT-304). */
export type T3CommentAttachmentInfo = PromptAttachmentInfo;

/**
 * Attachment prepared for inclusion in an agent's initial launch prompt (#BIT-304).
 * Small text attachments carry decoded `textContent` (or raw `data`) to inline; binary,
 * oversized, or unloaded attachments are listed with a `get_attachment` hint.
 */
export interface PromptAttachment extends PromptAttachmentInfo {
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  /** Decoded UTF-8 text when loaded and eligible to be inlined in the prompt. */
  readonly textContent?: string | undefined;
  /** Optional raw attachment bytes (decoded lazily during formatting when eligible). */
  readonly data?: Uint8Array | undefined;
}

/** Maximum size in bytes of a single text attachment inlined in a launch prompt (32 KiB, #BIT-304). */
export const PROMPT_ATTACHMENT_INLINE_MAX_BYTES = 32 * 1024;

/** Maximum combined UTF-8 bytes of all text attachments inlined in one launch prompt (64 KiB, #BIT-304). */
export const PROMPT_ATTACHMENT_INLINE_TOTAL_MAX_BYTES = 64 * 1024;

export interface FormatPromptAttachmentsOptions {
  /** Max byte size of a single text attachment to inline. Defaults to `PROMPT_ATTACHMENT_INLINE_MAX_BYTES`. */
  readonly maxInlineBytes?: number | undefined;
  /** Max combined UTF-8 bytes across all inlined attachments. Defaults to `PROMPT_ATTACHMENT_INLINE_TOTAL_MAX_BYTES`. */
  readonly maxTotalInlineBytes?: number | undefined;
}

export interface LoadPromptAttachmentsInput {
  readonly taskId: string;
  /** Umbrella/parent task ID when launching a child task (#BIT-304). */
  readonly umbrellaTaskId?: string | null | undefined;
}

export interface LoadPromptAttachmentsOptions extends FormatPromptAttachmentsOptions {
  readonly operationOptions?: OperationOptions | undefined;
}

export interface LaunchPromptAttachments {
  /** Attachments on the task itself, oldest first. */
  readonly taskAttachments: readonly PromptAttachment[];
  /** Attachments on the umbrella/parent task (empty for non-child tasks), oldest first. */
  readonly umbrellaAttachments: readonly PromptAttachment[];
}

export interface FormatLaunchPromptAttachmentsInput {
  readonly taskAttachments?: readonly PromptAttachment[] | undefined;
  readonly umbrellaAttachments?: readonly PromptAttachment[] | undefined;
  /** Ticket code or label of the umbrella task (e.g. `BIT-305`) for the umbrella section heading. */
  readonly umbrellaTaskCode?: string | undefined;
}

export interface FormattedLaunchPromptAttachments {
  readonly taskSection?: string | undefined;
  readonly umbrellaSection?: string | undefined;
}
