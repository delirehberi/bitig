import { useId, useRef, useState, type SyntheticEvent } from "react";
import { X } from "lucide-react";
import type { FeedbackFormSummary } from "@bitig/api-client";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { FeedbackFormFields } from "./FeedbackFormFields";
import {
  feedbackFormDraftFrom,
  emptyFeedbackFormDraft,
  type FeedbackFormDraft,
} from "./feedback-form-draft";

const ICON_SIZE = 16;
const SAVE_ERROR_FALLBACK = "Could not save the feedback form.";

export interface FeedbackFormDialogProps {
  /** The form being edited, or `null` to create one. */
  readonly editing: FeedbackFormSummary | null;
  readonly onClose: () => void;
  /** Saves the draft. Resolving closes the dialog; rejecting keeps it open and shows the message. */
  readonly onSave: (draft: FeedbackFormDraft) => Promise<void>;
}

function useFeedbackFormDraftState(editing: FeedbackFormSummary | null, onSave: (draft: FeedbackFormDraft) => Promise<void>) {
  const [draft, setDraft] = useState<FeedbackFormDraft>(() =>
    editing ? feedbackFormDraftFrom(editing) : emptyFeedbackFormDraft(),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function update<K extends keyof FeedbackFormDraft>(key: K, value: FeedbackFormDraft[K]): void {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (draft.name.trim().length === 0) {
      setError("Enter a name for the form.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onSave(draft);
    } catch (err) {
      setError(err instanceof Error && err.message.length > 0 ? err.message : SAVE_ERROR_FALLBACK);
    } finally {
      setSaving(false);
    }
  }

  return { draft, error, saving, update, handleSubmit };
}

function FeedbackDialogForm({
  editing,
  onClose,
  onSave,
}: FeedbackFormDialogProps) {
  const idPrefix = useId();
  const fieldId = (name: string): string => `${idPrefix}-${name}`;
  const { draft, error, saving, update, handleSubmit } = useFeedbackFormDraftState(editing, onSave);

  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      noValidate
    >
      <FeedbackFormFields draft={draft} fieldId={fieldId} onUpdate={update} />
      {error && (
        <p role="alert" className="m-0 text-2xs text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink-2 hover:bg-paper-2"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-md border border-accent/40 bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-soft/80 disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save form"}
        </button>
      </div>
    </form>
  );
}

export function FeedbackFormDialog({ editing, onClose, onSave }: FeedbackFormDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);
  const headingId = useId();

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
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg outline-none"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="absolute top-4 right-4 text-ink-3 transition-colors hover:text-ink"
        >
          <X size={ICON_SIZE} />
        </button>
        <h2 id={headingId} className="m-0 mb-4 pr-6 font-display text-lg font-bold text-ink">
          {editing ? "Edit feedback form" : "New feedback form"}
        </h2>
        <FeedbackDialogForm editing={editing} onClose={onClose} onSave={onSave} />
      </div>
    </div>
  );
}
