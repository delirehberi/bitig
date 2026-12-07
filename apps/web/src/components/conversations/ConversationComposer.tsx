import type { KeyboardEvent, ReactNode } from "react";
import { AlertTriangle, Send } from "lucide-react";

const ICON_SIZE = 13;

/** Ctrl/Cmd+Enter sends, matching the comment box and the project panel. */
function isSubmitShortcut(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return event.key === "Enter" && (event.ctrlKey || event.metaKey);
}

export interface ConversationComposerProps {
  /** Element ID of the textarea, unique on the page. */
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly submitLabel: string;
  readonly isSubmitting: boolean;
  readonly submitDisabled: boolean;
  readonly error: string | null;
  /** Shown above the actions, e.g. why sending is paused. */
  readonly notice?: string | undefined;
  /** Controls above the textarea, e.g. the project picker of a new conversation. */
  readonly leading?: ReactNode;
  /** Controls beside the send button, e.g. the model picker. */
  readonly toolbar?: ReactNode;
}

function ComposerFooter({
  toolbar,
  submitLabel,
  isSubmitting,
  submitDisabled,
  onSubmit,
}: {
  readonly toolbar: ReactNode;
  readonly submitLabel: string;
  readonly isSubmitting: boolean;
  readonly submitDisabled: boolean;
  readonly onSubmit: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-3">{toolbar}</div>
      <div className="flex items-center gap-3">
        <span className="hidden text-2xs text-ink-3 md:inline">Ctrl/Cmd+Enter to send</span>
        <button
          type="button"
          disabled={submitDisabled || isSubmitting}
          onClick={onSubmit}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send size={ICON_SIZE} aria-hidden="true" />
          {isSubmitting ? "Sending\u2026" : submitLabel}
        </button>
      </div>
    </div>
  );
}

/**
 * Bottom dock of the conversation screen. It is a flex child that never scrolls, so it stays in view
 * above the on-screen keyboard on phones while the messages scroll (#BIT-272).
 */
export function ConversationComposer(props: ConversationComposerProps) {
  const { id, label, placeholder, value, onChange, onSubmit, isSubmitting, submitDisabled, error, notice, leading } =
    props;

  return (
    <section
      className="flex shrink-0 flex-col gap-2 border-t border-rule bg-paper px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6"
    >
      {leading}
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        rows={3}
        disabled={isSubmitting}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (isSubmitShortcut(event)) {
            event.preventDefault();
            if (!submitDisabled) onSubmit();
          }
        }}
        placeholder={placeholder}
        className="max-h-48 w-full resize-y rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
      />
      {notice && <p className="m-0 text-2xs text-ink-3">{notice}</p>}
      {error && (
        <div
          role="alert"
          className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger"
        >
          <AlertTriangle size={ICON_SIZE} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      <ComposerFooter
        toolbar={props.toolbar}
        submitLabel={props.submitLabel}
        isSubmitting={isSubmitting}
        submitDisabled={submitDisabled}
        onSubmit={onSubmit}
      />
    </section>
  );
}
