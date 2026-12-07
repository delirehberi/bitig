import { useRef } from "react";
import { Upload } from "lucide-react";

const ICON_SIZE = 12;

interface AttachmentUploadControlProps {
  readonly busy: boolean;
  readonly disabled?: boolean | undefined;
  readonly busyLabel: string;
  readonly onSelectFiles: (files: File[]) => void;
}

export function AttachmentUploadControl({
  busy,
  disabled = false,
  busyLabel,
  onSelectFiles,
}: AttachmentUploadControlProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isDisabled = disabled || busy;

  return (
    <div>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        disabled={isDisabled}
        aria-label="Attach files"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            const selected = Array.from(e.target.files);
            e.target.value = "";
            onSelectFiles(selected);
          }
        }}
        className="sr-only"
      />
      <button
        type="button"
        disabled={isDisabled}
        onClick={() => {
          fileInputRef.current?.click();
        }}
        className="inline-flex items-center gap-1 rounded-md border border-rule px-2.5 py-1 text-2xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50"
      >
        <Upload size={ICON_SIZE} aria-hidden="true" />
        {busy ? busyLabel : "Attach file"}
      </button>
    </div>
  );
}
