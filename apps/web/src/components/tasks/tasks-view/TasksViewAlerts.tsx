import { X } from "lucide-react";
import type { Task } from "@bitig/core";

const ICON_SIZE = 16;

export function TasksErrorBanners(props: { readonly error: string | null; readonly feedbackError: string | null }) {
  if (!props.error && !props.feedbackError) return null;
  return (
    <>
      {props.error && (
        <div
          role="alert"
          className="rounded-md border border-danger/30 bg-danger-soft p-4 text-sm font-medium text-danger"
        >
          {props.error}
        </div>
      )}
      {props.feedbackError && (
        <div
          role="alert"
          className="rounded-md border border-danger/30 bg-danger-soft p-4 text-sm font-medium text-danger"
        >
          {props.feedbackError}
        </div>
      )}
    </>
  );
}

export function BulkFeedbackActionsBar(props: {
  readonly selectedFeedback: readonly Task[];
  readonly onRejectSelected: () => void;
  readonly onSpamSelected: () => void;
  readonly onClearSelection: () => void;
}) {
  if (props.selectedFeedback.length === 0) return null;
  return (
    <div
      role="region"
      aria-label="Bulk feedback actions"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-rule-strong bg-paper-3 p-3 text-xs"
    >
      <span className="font-semibold text-ink">{props.selectedFeedback.length} selected</span>
      <button
        type="button"
        onClick={props.onRejectSelected}
        className="rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1 font-semibold text-danger focus-visible:outline-focus"
      >
        Reject selected
      </button>
      <button
        type="button"
        onClick={props.onSpamSelected}
        className="rounded-md border border-danger/30 bg-paper px-2.5 py-1 font-semibold text-danger focus-visible:outline-focus"
      >
        Mark selected as spam
      </button>
      <button
        type="button"
        onClick={props.onClearSelection}
        className="rounded-md border border-rule bg-paper px-2.5 py-1 font-semibold text-ink-2 hover:text-ink focus-visible:outline-focus"
      >
        Clear selection
      </button>
    </div>
  );
}

export function MissingTaskAlert(props: { readonly viewTaskRef: string | undefined; readonly onDismiss: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2"
    >
      <span>
        No task <span className="font-mono font-semibold text-ink">{props.viewTaskRef}</span> was found. It may have
        been deleted, or its project key changed.
      </span>
      <button
        type="button"
        onClick={props.onDismiss}
        aria-label="Dismiss"
        className="rounded-md p-1 text-ink-3 hover:text-ink focus-visible:outline-focus"
      >
        <X size={ICON_SIZE} aria-hidden="true" />
      </button>
    </div>
  );
}
