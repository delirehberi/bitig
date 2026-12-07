import { CheckSquare, X } from "lucide-react";
import { ICON_SIZE } from "./constants";

interface TaskModalHeaderProps {
  readonly isEditing: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
}

export function TaskModalHeader({ isEditing, error, onClose }: TaskModalHeaderProps) {
  return (
    <>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close dialog"
        className="absolute top-4 right-4 text-ink-3 transition-colors hover:text-ink"
      >
        <X size={ICON_SIZE} />
      </button>

      <div className="mb-5 flex items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
          <CheckSquare size={18} />
        </div>
        <div>
          <h2 id="task-modal-title" className="m-0 font-display text-lg font-bold text-ink">
            {isEditing ? "Edit Task" : "New Task"}
          </h2>
          <p className="m-0 text-xs text-ink-3">Record and track action items</p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
        >
          {error}
        </div>
      )}
    </>
  );
}
