import { useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import { PROJECT_T3_THREAD_TITLE_MAX, type ProjectT3Thread } from "@bitig/core";
import type { ThreadManagement } from "./useThreadManagement";

const ICON_SIZE = 12;

/** The conversation's title, with inline renaming (#BIT-273). */
export function ConversationTitle({
  thread,
  management,
}: {
  readonly thread: ProjectT3Thread;
  readonly management: ThreadManagement;
}) {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(thread.title);

  function startTitleEdit() {
    management.clearError();
    setTitleDraft(thread.title);
    setIsEditingTitle(true);
  }

  function cancelTitleEdit() {
    setIsEditingTitle(false);
    setTitleDraft(thread.title);
  }

  async function submitTitleEdit() {
    const nextTitle = titleDraft.trim();
    if (!nextTitle) return;
    if (nextTitle === thread.title) {
      setIsEditingTitle(false);
      return;
    }
    if (await management.update({ title: nextTitle }, "Could not rename conversation.")) {
      setIsEditingTitle(false);
    }
  }

  if (isEditingTitle) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submitTitleEdit();
        }}
        className="flex items-center gap-1"
      >
        <input
          type="text"
          aria-label="Conversation title"
          value={titleDraft}
          maxLength={PROJECT_T3_THREAD_TITLE_MAX}
          disabled={management.isUpdating}
          autoFocus
          onChange={(event) => {
            setTitleDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancelTitleEdit();
            }
          }}
          className="min-w-0 rounded-sm border border-rule bg-paper px-2 py-0.5 font-display text-sm font-bold text-ink"
        />
        <button
          type="submit"
          aria-label="Save conversation title"
          disabled={management.isUpdating || titleDraft.trim() === ""}
          className="inline-flex items-center justify-center rounded-sm border border-rule bg-paper p-1 text-ink-2 hover:bg-paper-3 disabled:opacity-50"
        >
          <Check size={ICON_SIZE} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Cancel conversation rename"
          disabled={management.isUpdating}
          onClick={cancelTitleEdit}
          className="inline-flex items-center justify-center rounded-sm border border-rule bg-paper p-1 text-ink-3 hover:text-ink"
        >
          <X size={ICON_SIZE} aria-hidden="true" />
        </button>
      </form>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      <h2
        onClick={startTitleEdit}
        className="m-0 cursor-pointer truncate font-display text-sm font-bold text-ink hover:underline"
        title={thread.title}
      >
        {thread.title}
      </h2>
      <button
        type="button"
        onClick={startTitleEdit}
        aria-label="Rename conversation"
        disabled={management.isUpdating}
        className="inline-flex shrink-0 items-center justify-center rounded-sm p-1 text-ink-3 hover:bg-paper-3 hover:text-ink"
      >
        <Pencil size={ICON_SIZE} aria-hidden="true" />
      </button>
    </div>
  );
}
