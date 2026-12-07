import type { RefObject } from "react";
import { File as FileIcon, X } from "lucide-react";
import { encodeBase64, isImageAttachmentMimeType } from "@bitig/core";
import { extractFilesFromClipboard, formatByteSize } from "./attachment-utils";
import type { StagedAttachmentItem } from "./TaskAttachments";

interface StagedCommentAttachmentListProps {
  readonly items: readonly StagedAttachmentItem[];
  readonly disabled: boolean;
  readonly onRemove: (id: string) => void;
  readonly className?: string;
}

function StagedAttachmentThumbnail({ item }: { readonly item: StagedAttachmentItem }) {
  if (isImageAttachmentMimeType(item.mimeType)) {
    return (
      <img
        src={`data:${item.mimeType};base64,${encodeBase64(item.data)}`}
        alt={item.name}
        className="size-9 shrink-0 rounded border border-rule object-cover"
      />
    );
  }
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded border border-rule bg-paper text-ink-3">
      <FileIcon size={13} aria-hidden="true" />
    </span>
  );
}

export function StagedCommentAttachmentList({
  items,
  disabled,
  onRemove,
  className = "",
}: StagedCommentAttachmentListProps) {
  if (items.length === 0) return null;
  return (
    <ul
      data-testid="staged-comment-attachments"
      aria-label="Staged comment attachments"
      className={`m-0 flex list-none flex-wrap gap-2 p-0 ${className}`}
    >
      {items.map((item) => (
        <li
          key={item.id}
          className="inline-flex max-w-full items-center gap-2 rounded-md border border-rule bg-paper-2 px-2 py-1.5 text-xs text-ink"
        >
          <StagedAttachmentThumbnail item={item} />
          <span className="min-w-0">
            <span className="block truncate font-medium text-ink">{item.name}</span>
            <span className="block font-mono text-2xs text-ink-3">{formatByteSize(item.data.byteLength)}</span>
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              onRemove(item.id);
            }}
            aria-label={`Remove attachment ${item.name}`}
            title={`Remove ${item.name}`}
            className="ml-1 shrink-0 rounded p-0.5 text-ink-3 transition-colors hover:bg-paper hover:text-danger disabled:opacity-50"
          >
            <X size={12} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

export interface CommentDraftAndFileFieldsProps {
  readonly inputId: string;
  readonly labelText: string;
  readonly draft: string;
  readonly placeholder: string;
  readonly textareaClassName: string;
  readonly fileInputRef: RefObject<HTMLInputElement | null>;
  readonly onDraftChange: (value: string) => void;
  readonly onStageFiles: (files: FileList | readonly File[]) => void;
  readonly onSubmitShortcut: () => void;
}

function HiddenCommentFileInput({
  fileInputRef,
  onStageFiles,
}: {
  readonly fileInputRef: RefObject<HTMLInputElement | null>;
  readonly onStageFiles: (files: FileList | readonly File[]) => void;
}) {
  return (
    <input
      ref={fileInputRef}
      type="file"
      multiple
      aria-label="Attach files to comment"
      className="hidden"
      onChange={(e) => {
        if (e.target.files) {
          onStageFiles(e.target.files);
          e.target.value = "";
        }
      }}
    />
  );
}

export function CommentDraftAndFileFields({
  inputId,
  labelText,
  draft,
  placeholder,
  textareaClassName,
  fileInputRef,
  onDraftChange,
  onStageFiles,
  onSubmitShortcut,
}: CommentDraftAndFileFieldsProps) {
  return (
    <>
      <HiddenCommentFileInput fileInputRef={fileInputRef} onStageFiles={onStageFiles} />
      <label htmlFor={inputId} className="sr-only">
        {labelText}
      </label>
      <CommentTextarea
        inputId={inputId}
        draft={draft}
        placeholder={placeholder}
        textareaClassName={textareaClassName}
        onDraftChange={onDraftChange}
        onStageFiles={onStageFiles}
        onSubmitShortcut={onSubmitShortcut}
      />
    </>
  );
}

interface CommentTextareaProps {
  readonly inputId: string;
  readonly draft: string;
  readonly placeholder: string;
  readonly textareaClassName: string;
  readonly onDraftChange: (value: string) => void;
  readonly onStageFiles: (files: FileList | readonly File[]) => void;
  readonly onSubmitShortcut: () => void;
}

function CommentTextarea({
  inputId,
  draft,
  placeholder,
  textareaClassName,
  onDraftChange,
  onStageFiles,
  onSubmitShortcut,
}: CommentTextareaProps) {
  return (
    <textarea
      id={inputId}
      value={draft}
      onChange={(e) => {
        onDraftChange(e.target.value);
      }}
      onPaste={(e) => {
        const files = extractFilesFromClipboard(e.clipboardData);
        if (files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        onStageFiles(files);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          onSubmitShortcut();
        }
      }}
      rows={2}
      placeholder={placeholder}
      className={textareaClassName}
    />
  );
}
