import { useEffect, useState } from "react";
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Download,
  File as FileIcon,
  FileText,
  Image as ImageIcon,
  Trash2,
} from "lucide-react";
import {
  decodeUtf8,
  encodeBase64,
  isImageAttachmentMimeType,
  isMarkdownAttachment,
  isTextAttachmentMimeType,
  type Attachment,
  type AttachmentContent,
  type OperationOptions,
} from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Markdown } from "../Markdown";
import { formatByteSize } from "./attachment-utils";

const ICON_SIZE = 12;

function isPreviewable(attachment: Attachment): boolean {
  return (
    isMarkdownAttachment(attachment) ||
    isTextAttachmentMimeType(attachment.mimeType) ||
    isImageAttachmentMimeType(attachment.mimeType)
  );
}

function AttachmentTypeIcon({ attachment }: { readonly attachment: Attachment }) {
  if (isImageAttachmentMimeType(attachment.mimeType)) {
    return <ImageIcon size={ICON_SIZE} aria-hidden="true" />;
  }
  if (isMarkdownAttachment(attachment) || isTextAttachmentMimeType(attachment.mimeType)) {
    return <FileText size={ICON_SIZE} aria-hidden="true" />;
  }
  return <FileIcon size={ICON_SIZE} aria-hidden="true" />;
}

function triggerBrowserDownload(loaded: AttachmentContent): void {
  const copy = new Uint8Array(loaded.data.byteLength);
  copy.set(loaded.data);
  const blob = new Blob([copy.buffer], { type: loaded.mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = loaded.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

interface AttachmentPreviewBodyProps {
  readonly attachment: Attachment;
  readonly loadingPreview: boolean;
  readonly previewError: string | null;
  readonly content: AttachmentContent | null;
}

function AttachmentPreviewBody({
  attachment,
  loadingPreview,
  previewError,
  content,
}: AttachmentPreviewBodyProps) {
  const isImage = isImageAttachmentMimeType(attachment.mimeType);
  const isMarkdown = isMarkdownAttachment(attachment);
  const isText = isTextAttachmentMimeType(attachment.mimeType);

  return (
    <div className="mt-2 border-t border-rule pt-2">
      {loadingPreview && <p className="m-0 text-xs text-ink-3">Loading preview{"\u2026"}</p>}
      {previewError && (
        <p role="alert" className="m-0 text-xs text-danger">
          {previewError}
        </p>
      )}
      {content && isImage && (
        <img
          src={`data:${content.mimeType};base64,${encodeBase64(content.data)}`}
          alt={attachment.name}
          className="max-h-72 max-w-full rounded border border-rule object-contain"
        />
      )}
      {content && isMarkdown && (
        <Markdown content={decodeUtf8(content.data)} className="text-sm text-ink" />
      )}
      {content && !isMarkdown && isText && (
        <pre className="m-0 max-h-60 overflow-auto rounded border border-rule bg-paper p-2 font-mono text-xs text-ink">
          {decodeUtf8(content.data)}
        </pre>
      )}
    </div>
  );
}

interface AttachmentTitleControlProps {
  readonly attachment: Attachment;
  readonly canPreview: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}

function AttachmentTitleControl({
  attachment,
  canPreview,
  expanded,
  onToggle,
}: AttachmentTitleControlProps) {
  if (!canPreview) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-ink-2">
        <AttachmentTypeIcon attachment={attachment} />
        <span>{attachment.name}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-label={`${expanded ? "Hide" : "Show"} preview for ${attachment.name}`}
      className="inline-flex items-center gap-1 font-semibold text-ink-2 transition-colors hover:text-ink"
    >
      {expanded ? (
        <ChevronDown size={ICON_SIZE} aria-hidden="true" />
      ) : (
        <ChevronRight size={ICON_SIZE} aria-hidden="true" />
      )}
      <AttachmentTypeIcon attachment={attachment} />
      <span>{attachment.name}</span>
    </button>
  );
}

interface AttachmentHeaderRowProps {
  readonly attachment: Attachment;
  readonly canPreview: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onDownload: () => void;
  readonly onDelete: () => void;
}

function AttachmentHeaderRow({
  attachment,
  canPreview,
  expanded,
  onToggle,
  onDownload,
  onDelete,
}: AttachmentHeaderRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-3">
      <AttachmentTitleControl
        attachment={attachment}
        canPreview={canPreview}
        expanded={expanded}
        onToggle={onToggle}
      />
      <span className="font-mono">({formatByteSize(attachment.size)})</span>
      {attachment.createdBy && (
        <span className="inline-flex items-center gap-0.5">
          <Bot size={11} aria-hidden="true" />
          <span>{attachment.createdBy}</span>
        </span>
      )}
      <time dateTime={attachment.createdAt} title={formatFullTimestamp(attachment.createdAt)}>
        {formatTimeAgo(attachment.createdAt)}
      </time>
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          onClick={onDownload}
          aria-label={`Download ${attachment.name}`}
          title={`Download ${attachment.name}`}
          className="text-ink-3 transition-colors hover:text-ink"
        >
          <Download size={ICON_SIZE} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete attachment ${attachment.name}`}
          title={`Delete ${attachment.name}`}
          className="text-ink-3 transition-colors hover:text-danger"
        >
          <Trash2 size={ICON_SIZE} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

interface AttachmentItemProps {
  readonly attachment: Attachment;
  readonly loadContent: (id: string, opts?: OperationOptions) => Promise<AttachmentContent | null>;
  readonly onDelete: () => void;
}

interface AttachmentPreviewSource {
  readonly attachment: Attachment;
  readonly canPreview: boolean;
  readonly expanded: boolean;
  readonly loadContent: AttachmentItemProps["loadContent"];
}

function useAttachmentPreview({ attachment, canPreview, expanded, loadContent }: AttachmentPreviewSource) {
  const [content, setContent] = useState<AttachmentContent | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    if (!canPreview || !expanded || content !== null) return;
    const controller = new AbortController();
    loadContent(attachment.id, { signal: controller.signal })
      .then((loaded) => {
        if (!controller.signal.aborted) setContent(loaded);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setPreviewError(err instanceof Error ? err.message : "Failed to load preview");
        }
      });
    return () => {
      controller.abort();
    };
  }, [attachment.id, canPreview, content, expanded, loadContent]);

  return { content, previewError, setPreviewError };
}

export function AttachmentItem({ attachment, loadContent, onDelete }: AttachmentItemProps) {
  const canPreview = isPreviewable(attachment);
  const [expanded, setExpanded] = useState(canPreview);
  const { content, previewError, setPreviewError } = useAttachmentPreview({
    attachment,
    canPreview,
    expanded,
    loadContent,
  });
  const loadingPreview = canPreview && expanded && content === null && previewError === null;

  async function handleDownload() {
    try {
      const loaded = content ?? (await loadContent(attachment.id));
      if (loaded) triggerBrowserDownload(loaded);
    } catch (err: unknown) {
      setPreviewError(err instanceof Error ? err.message : "Failed to download attachment");
    }
  }

  return (
    <li className="rounded-md border border-rule bg-paper-2 px-3 py-2">
      <AttachmentHeaderRow
        attachment={attachment}
        canPreview={canPreview}
        expanded={expanded}
        onToggle={() => {
          setExpanded((prev) => !prev);
        }}
        onDownload={() => {
          void handleDownload();
        }}
        onDelete={onDelete}
      />
      {canPreview && expanded && (
        <AttachmentPreviewBody
          attachment={attachment}
          loadingPreview={loadingPreview}
          previewError={previewError}
          content={content}
        />
      )}
    </li>
  );
}
