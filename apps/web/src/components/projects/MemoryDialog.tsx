import { useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useFocusTrap } from "../../hooks/useFocusTrap";

const ICON_SIZE = 16;

export const FIELD_CLASS =
  "w-full rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink focus-visible:outline-focus disabled:opacity-50";
export const LABEL_CLASS = "flex flex-col gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3";

interface MemoryDialogProps {
  readonly headingId: string;
  readonly closeLabel: string;
  readonly widthClass: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** The modal frame both project memory dialogs share. */
export function MemoryDialog({ headingId, closeLabel, widthClass, onClose, children }: MemoryDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      className="fixed inset-0 z-modal flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`relative max-h-[90vh] w-full ${widthClass} overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg outline-none`}
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="absolute top-4 right-4 text-ink-3 transition-colors hover:text-ink"
        >
          <X size={ICON_SIZE} />
        </button>
        {children}
      </div>
    </div>
  );
}

interface MemoryDialogFooterProps {
  readonly error: string | null;
  readonly saving: boolean;
  readonly submitLabel: string;
  readonly onClose: () => void;
}

export function MemoryDialogFooter({ error, saving, submitLabel, onClose }: MemoryDialogFooterProps) {
  return (
    <>
      {error && (
        <p role="alert" className="m-0 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-medium text-ink-2 hover:bg-paper-2 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-md bg-accent px-4 py-1.5 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </div>
    </>
  );
}

interface MemoryFieldProps {
  readonly label: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  /** Renders a textarea with this many rows instead of a single-line input. */
  readonly rows?: number;
  readonly className?: string;
  readonly maxLength?: number;
  readonly placeholder?: string;
}

export function MemoryField({ label, rows, className, value, onChange, ...control }: MemoryFieldProps) {
  const props = {
    ...control,
    value,
    className: className ? `${FIELD_CLASS} ${className}` : FIELD_CLASS,
    onChange: (event: { target: { value: string } }) => {
      onChange(event.target.value);
    },
  };
  return (
    <label className={LABEL_CLASS}>
      {label}
      {rows === undefined ? <input {...props} /> : <textarea rows={rows} {...props} />}
    </label>
  );
}
