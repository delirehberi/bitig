import { useCallback, useRef, useState } from "react";
import { Paperclip } from "lucide-react";
import {
  ATTACHMENT_MAX_BYTES,
  AttachmentNameSchema,
  assertTaskAttachmentQuota,
  type AttachmentMimeType,
} from "@bitig/core";
import type { AddAttachmentFileInput } from "../../hooks/useAttachments";
import { AttachmentItem } from "./AttachmentItem";
import { AttachmentUploadControl } from "./AttachmentUploadControl";
import { useGlobalPasteFiles } from "./use-global-paste-files";
import { fileToAttachmentInput } from "./attachment-utils";

const ICON_SIZE = 12;

export interface StagedAttachmentItem extends AddAttachmentFileInput {
  readonly id: string;
  readonly name: string;
  readonly mimeType: AttachmentMimeType;
  readonly size: number;
  readonly createdAt: string;
  readonly data: Uint8Array;
}

type RawFilePayload = Awaited<ReturnType<typeof fileToAttachmentInput>>;

function buildStagedAttachmentItem(
  payload: RawFilePayload,
  existing: readonly StagedAttachmentItem[],
  seq: number,
): StagedAttachmentItem {
  const parsedName = AttachmentNameSchema.safeParse(payload.name);
  if (!parsedName.success) {
    throw new Error(parsedName.error.issues[0]?.message ?? "Invalid attachment name");
  }
  if (payload.data.byteLength === 0) {
    throw new Error("Attachment must not be empty");
  }
  if (payload.data.byteLength > ATTACHMENT_MAX_BYTES) {
    throw new Error(`Attachment exceeds maximum size of ${String(ATTACHMENT_MAX_BYTES)} bytes`);
  }
  assertTaskAttachmentQuota(existing, payload.data.byteLength, "addAttachment");
  return {
    id: `staged-${String(Date.now())}-${String(seq)}`,
    name: parsedName.data,
    mimeType: payload.mimeType,
    size: payload.data.byteLength,
    createdAt: new Date().toISOString(),
    data: payload.data,
  };
}

interface StagedAttachmentsListProps {
  readonly items: readonly StagedAttachmentItem[];
  readonly onRemove: (id: string) => void;
}

function StagedAttachmentsList({ items, onRemove }: StagedAttachmentsListProps) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {items.map((item) => (
        <AttachmentItem
          key={item.id}
          attachment={{
            id: item.id,
            taskId: "staged",
            name: item.name,
            mimeType: item.mimeType,
            size: item.size,
            createdAt: item.createdAt,
          }}
          loadContent={() =>
            Promise.resolve({
              id: item.id,
              taskId: "staged",
              name: item.name,
              mimeType: item.mimeType,
              size: item.size,
              createdAt: item.createdAt,
              data: item.data,
            })
          }
          onDelete={() => {
            onRemove(item.id);
          }}
        />
      ))}
    </ul>
  );
}

function useStagedAttachmentFiles(
  items: readonly StagedAttachmentItem[],
  disabled: boolean,
  onChange: (items: StagedAttachmentItem[]) => void,
) {
  const [isReading, setIsReading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const nextIdRef = useRef(0);

  const stageFiles = useCallback(
    async (files: Iterable<File>) => {
      const list = Array.from(files);
      if (list.length === 0 || disabled) return;
      setIsReading(true);
      setActionError(null);
      try {
        const next = [...items];
        for (const file of list) {
          const payload = await fileToAttachmentInput(file);
          next.push(buildStagedAttachmentItem(payload, next, ++nextIdRef.current));
        }
        onChange(next);
      } catch (err: unknown) {
        setActionError(err instanceof Error ? err.message : "Failed to stage attachment");
      } finally {
        setIsReading(false);
      }
    },
    [disabled, items, onChange],
  );

  const handlePastedFiles = useCallback(
    (files: File[]) => {
      void stageFiles(files);
    },
    [stageFiles],
  );

  useGlobalPasteFiles(disabled, handlePastedFiles);

  return { isReading, actionError, setActionError, stageFiles };
}

interface StagedTaskAttachmentsProps {
  readonly items: readonly StagedAttachmentItem[];
  readonly onChange: (items: StagedAttachmentItem[]) => void;
  readonly disabled?: boolean | undefined;
}

interface StagedAttachmentsBodyProps {
  readonly items: StagedTaskAttachmentsProps["items"];
  readonly actionError: string | null;
  readonly onRemove: (id: string) => void;
}

function StagedAttachmentsBody({ items, actionError, onRemove }: StagedAttachmentsBodyProps) {
  return (
    <>
      {actionError && (
        <p role="alert" className="m-0 mb-2 text-xs text-danger">
          {actionError}
        </p>
      )}
      {items.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">
          No attachments yet. Drop files here, paste an image, or click Attach file.
        </p>
      ) : (
        <StagedAttachmentsList items={items} onRemove={onRemove} />
      )}
    </>
  );
}

interface StagedAttachmentsHeaderProps {
  readonly countSuffix: string;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onSelectFiles: (files: FileList | readonly File[]) => void;
}

function StagedAttachmentsHeader({ countSuffix, busy, disabled, onSelectFiles }: StagedAttachmentsHeaderProps) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 id="task-modal-attachments" className="m-0 flex items-center gap-1 text-xs font-semibold text-ink-2">
        <Paperclip size={ICON_SIZE} aria-hidden="true" />
        Attachments{countSuffix}
      </h3>
      <AttachmentUploadControl
        busy={busy}
        disabled={disabled}
        busyLabel={"Attaching…"}
        onSelectFiles={onSelectFiles}
      />
    </div>
  );
}

export function StagedTaskAttachments({ items, onChange, disabled = false }: StagedTaskAttachmentsProps) {
  const [isDragging, setIsDragging] = useState(false);
  const { isReading, actionError, setActionError, stageFiles } = useStagedAttachmentFiles(
    items,
    disabled,
    onChange,
  );
  const countSuffix = items.length > 0 ? ` (${String(items.length)})` : "";
  const dragClass = isDragging ? "border border-dashed border-accent bg-accent-soft/20 p-2" : "";

  return (
    <section
      aria-labelledby="task-modal-attachments"
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setIsDragging(true);
      }}
      onDragLeave={() => {
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (!disabled && e.dataTransfer.files.length > 0) void stageFiles(e.dataTransfer.files);
      }}
      className={`rounded-md transition-colors ${dragClass}`}
    >
      <StagedAttachmentsHeader
        countSuffix={countSuffix}
        busy={isReading}
        disabled={disabled}
        onSelectFiles={(selected) => {
          void stageFiles(selected);
        }}
      />

      <StagedAttachmentsBody
        items={items}
        actionError={actionError}
        onRemove={(id) => {
          setActionError(null);
          onChange(items.filter((entry) => entry.id !== id));
        }}
      />
    </section>
  );
}
