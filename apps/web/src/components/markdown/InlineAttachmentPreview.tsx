import {
  decodeUtf8,
  encodeBase64,
  isImageAttachmentMimeType,
  isMarkdownAttachment,
  isTextAttachmentMimeType,
  type AttachmentContent,
} from "@bitig/core";
import { Download, File as FileIcon, FileText, Paperclip } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { AttachmentStorageContext, downloadAttachmentContent, formatByteSize } from "./markdown-utils";

function LoadedAttachmentPreview({ content, label }: { readonly content: AttachmentContent; readonly label: string }) {
  if (isImageAttachmentMimeType(content.mimeType)) {
    return (
      <span className="my-1 inline-flex flex-col gap-1">
        <img
          src={`data:${content.mimeType};base64,${encodeBase64(content.data)}`}
          alt={label || content.name}
          className="max-h-72 max-w-full rounded border border-rule object-contain"
        />
      </span>
    );
  }

  const isText = isTextAttachmentMimeType(content.mimeType) || isMarkdownAttachment(content);
  const TypeIcon = isText ? FileText : FileIcon;

  return (
    <span
      data-testid={`comment-attachment-${content.id}`}
      className="my-1 inline-flex flex-col gap-1.5 rounded-md border border-rule bg-paper p-2 text-xs text-ink"
    >
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <TypeIcon size={12} aria-hidden="true" className="shrink-0 text-ink-3" />
        <a
          href={`/api/attachments/${content.id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-accent-ink underline hover:opacity-80 focus-visible:outline-focus"
        >
          {content.name}
        </a>
        <span className="font-mono text-2xs text-ink-3">({formatByteSize(content.size)})</span>
        <button
          type="button"
          onClick={() => {
            downloadAttachmentContent(content);
          }}
          aria-label={`Download ${content.name}`}
          title={`Download ${content.name}`}
          className="ml-auto inline-flex items-center gap-1 text-ink-3 transition-colors hover:text-ink"
        >
          <Download size={12} aria-hidden="true" />
        </button>
      </span>
      {isText && (
        <code className="block max-h-40 overflow-auto rounded border border-rule bg-paper-2 p-1.5 font-mono text-2xs text-ink whitespace-pre-wrap">
          {decodeUtf8(content.data)}
        </code>
      )}
    </span>
  );
}

function UnloadedAttachmentFallback({
  attachmentId,
  label,
  isLoading,
  isImageSyntax,
}: {
  readonly attachmentId: string;
  readonly label: string;
  readonly isLoading: boolean;
  readonly isImageSyntax: boolean;
}) {
  if (isLoading) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-rule bg-paper px-2 py-0.5 text-xs text-ink-3">
        <Paperclip size={12} aria-hidden="true" />
        <span>{label || attachmentId}</span>
      </span>
    );
  }
  if (isImageSyntax) {
    return (
      <img
        src={`/api/attachments/${attachmentId}`}
        alt={label || "Attachment"}
        className="my-1 max-h-72 max-w-full rounded border border-rule object-contain"
      />
    );
  }
  return (
    <a
      href={`/api/attachments/${attachmentId}`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 rounded border border-rule bg-paper px-2 py-0.5 text-xs font-medium text-accent-ink underline hover:opacity-80 focus-visible:outline-focus"
    >
      <Paperclip size={12} aria-hidden="true" />
      <span>{label || attachmentId}</span>
    </a>
  );
}

export function InlineAttachmentPreview({
  attachmentId,
  label,
  isImageSyntax,
}: {
  readonly attachmentId: string;
  readonly label: string;
  readonly isImageSyntax: boolean;
}) {
  const storage = useContext(AttachmentStorageContext);
  const [loadedState, setLoadedState] = useState<{
    readonly attachmentId: string;
    readonly content: AttachmentContent | null;
  } | null>(null);

  useEffect(() => {
    if (!storage) return;
    const controller = new AbortController();
    storage
      .getAttachment(attachmentId, { signal: controller.signal })
      .then((loaded) => {
        if (!controller.signal.aborted) setLoadedState({ attachmentId, content: loaded });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadedState({ attachmentId, content: null });
      });
    return () => {
      controller.abort();
    };
  }, [attachmentId, storage]);

  const content = loadedState?.attachmentId === attachmentId ? loadedState.content : null;
  if (content) return <LoadedAttachmentPreview content={content} label={label} />;

  const isLoading = storage !== undefined && loadedState?.attachmentId !== attachmentId;
  return (
    <UnloadedAttachmentFallback
      attachmentId={attachmentId}
      label={label}
      isLoading={isLoading}
      isImageSyntax={isImageSyntax}
    />
  );
}
