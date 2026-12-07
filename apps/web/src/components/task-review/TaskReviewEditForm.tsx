import { useState } from "react";
import type { ReviewTask, ReviewTaskEdit } from "./types";

export interface TaskReviewEditFormProps {
  readonly task: ReviewTask;
  readonly isBusy: boolean;
  readonly onSave: (edit: ReviewTaskEdit) => Promise<boolean>;
  readonly onClose: () => void;
}

const FIELD_CLASSES = "w-full min-w-0 rounded-sm border border-rule bg-paper px-2 py-1 text-ink";

function EditFormActions({
  canSave,
  isBusy,
  onClose,
}: {
  readonly canSave: boolean;
  readonly isBusy: boolean;
  readonly onClose: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="submit"
        disabled={!canSave}
        className="rounded-md border border-accent bg-accent-soft px-2.5 py-1 text-2xs font-semibold text-accent-ink disabled:opacity-50"
      >
        Save
      </button>
      <button
        type="button"
        disabled={isBusy}
        onClick={onClose}
        className="rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        Cancel
      </button>
    </div>
  );
}

/** Inline editing of a drafted task's title and description. */
export function TaskReviewEditForm({ task, isBusy, onSave, onClose }: TaskReviewEditFormProps) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const canSave = !isBusy && title.trim() !== "";

  async function submit() {
    if (!canSave) return;
    if (await onSave({ title: title.trim(), description })) onClose();
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-2"
    >
      <input
        type="text"
        aria-label="Task title"
        value={title}
        disabled={isBusy}
        autoFocus
        onChange={(event) => {
          setTitle(event.target.value);
        }}
        className={`${FIELD_CLASSES} text-sm font-semibold`}
      />
      <textarea
        aria-label="Task description"
        value={description}
        disabled={isBusy}
        rows={6}
        onChange={(event) => {
          setDescription(event.target.value);
        }}
        className={`${FIELD_CLASSES} resize-y text-xs`}
      />
      <EditFormActions canSave={canSave} isBusy={isBusy} onClose={onClose} />
    </form>
  );
}
