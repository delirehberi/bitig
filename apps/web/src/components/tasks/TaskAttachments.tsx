import { useCallback, useState } from "react";
import { Paperclip } from "lucide-react";
import type { Attachment, AttachmentContent, OperationOptions, StorageProvider } from "@bitig/core";
import { useAttachments } from "../../hooks/useAttachments";
import { AttachmentItem } from "./AttachmentItem";
import { AttachmentUploadControl } from "./AttachmentUploadControl";
import { useGlobalPasteFiles } from "./use-global-paste-files";
import { StagedTaskAttachments, type StagedAttachmentItem } from "./StagedTaskAttachments";
import { fileToAttachmentInput } from "./attachment-utils";

export { StagedTaskAttachments };
export type { StagedAttachmentItem };

const ICON_SIZE = 12;

interface TaskAttachmentsBodyProps {
  readonly attachments: readonly Attachment[];
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly actionError: string | null;
  readonly getAttachment: (id: string, opts?: OperationOptions) => Promise<AttachmentContent | null>;
  readonly onRemove: (id: string) => void;
}

function TaskAttachmentsBody({
  attachments,
  isLoading,
  error,
  actionError,
  getAttachment,
  onRemove,
}: TaskAttachmentsBodyProps) {
  return (
    <>
      {isLoading && <p className="m-0 mb-2 text-sm text-ink-3">Loading attachments{"\u2026"}</p>}
      {error && (
        <p role="alert" className="m-0 mb-2 text-sm text-danger">
          {error}
        </p>
      )}
      {actionError && (
        <p role="alert" className="m-0 mb-2 text-xs text-danger">
          {actionError}
        </p>
      )}
      {!isLoading && !error && attachments.length === 0 && (
        <p className="m-0 mb-2 text-xs text-ink-3">
          No attachments yet. Drop files here, paste an image, or click Attach file.
        </p>
      )}
      {attachments.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {attachments.map((attachment) => (
            <AttachmentItem
              key={attachment.id}
              attachment={attachment}
              loadContent={getAttachment}
              onDelete={() => {
                onRemove(attachment.id);
              }}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function useTaskAttachmentActions(storage: StorageProvider, taskId: string) {
  const hook = useAttachments(storage, taskId);
  const [isUploading, setIsUploading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const uploadFiles = useCallback(
    async (files: Iterable<File>) => {
      const list = Array.from(files);
      if (list.length === 0) return;
      setIsUploading(true);
      setActionError(null);
      try {
        for (const file of list) {
          await hook.addAttachment(await fileToAttachmentInput(file));
        }
      } catch (err: unknown) {
        setActionError(err instanceof Error ? err.message : "Failed to upload attachment");
      } finally {
        setIsUploading(false);
      }
    },
    [hook],
  );

  const handlePastedFiles = useCallback(
    (files: File[]) => {
      void uploadFiles(files);
    },
    [uploadFiles],
  );

  useGlobalPasteFiles(hook.unsupported, handlePastedFiles);

  async function remove(id: string) {
    setActionError(null);
    try {
      await hook.deleteAttachment(id);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to delete attachment");
    }
  }

  return { ...hook, isUploading, actionError, uploadFiles, remove };
}

interface TaskAttachmentsProps {
  readonly storage: StorageProvider;
  readonly taskId: string;
}

function TaskAttachmentsHeader({
  count,
  isUploading,
  onUploadFiles,
}: {
  readonly count: number;
  readonly isUploading: boolean;
  readonly onUploadFiles: (files: Iterable<File>) => void;
}) {
  const countSuffix = count > 0 ? ` (${String(count)})` : "";
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3
        id="task-detail-attachments"
        className="m-0 flex items-center gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3"
      >
        <Paperclip size={ICON_SIZE} aria-hidden="true" />
        Attachments{countSuffix}
      </h3>
      <AttachmentUploadControl busy={isUploading} busyLabel={"Uploading\u2026"} onSelectFiles={onUploadFiles} />
    </div>
  );
}

/** A task's file attachments, with upload (picker, drag-and-drop, paste), inline preview, and delete. */
export function TaskAttachments({ storage, taskId }: TaskAttachmentsProps) {
  const state = useTaskAttachmentActions(storage, taskId);
  const [isDragging, setIsDragging] = useState(false);

  if (state.unsupported) return null;

  const dragClass = isDragging ? "border border-dashed border-accent bg-accent-soft/20 p-2" : "";

  return (
    <section
      aria-labelledby="task-detail-attachments"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => {
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files.length > 0) void state.uploadFiles(e.dataTransfer.files);
      }}
      className={`mb-5 rounded-md transition-colors ${dragClass}`}
    >
      <TaskAttachmentsHeader
        count={state.attachments.length}
        isUploading={state.isUploading}
        onUploadFiles={(selected) => {
          void state.uploadFiles(selected);
        }}
      />
      <TaskAttachmentsBody
        attachments={state.attachments}
        isLoading={state.isLoading}
        error={state.error}
        actionError={state.actionError}
        getAttachment={state.getAttachment}
        onRemove={(id) => {
          void state.remove(id);
        }}
      />
    </section>
  );
}
