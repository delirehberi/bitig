import { Archive, ArchiveRestore, ExternalLink, Info, PanelRightClose, PanelRightOpen, Pin } from "lucide-react";
import type { ProjectT3Thread } from "@bitig/core";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../tasks/t3-run-state";
import type { ThreadManagement } from "./useThreadManagement";

const ICON_SIZE = 12;

export interface ConversationHeaderActionsProps {
  readonly thread: ProjectT3Thread;
  readonly management: ThreadManagement;
  readonly link: string | undefined;
  readonly isRailOpen: boolean;
  readonly onToggleRail: () => void;
  readonly onOpenDetails: () => void;
}

/** State badge, pin, archive, T3 link and details toggles of the open conversation. */
export function ConversationHeaderActions({
  thread,
  management,
  link,
  isRailOpen,
  onToggleRail,
  onOpenDetails,
}: ConversationHeaderActionsProps) {
  const isPinned = Boolean(thread.pinnedAt);
  const isArchived = Boolean(thread.archivedAt);

  function togglePin() {
    return management.update({ pinned: !isPinned }, "Could not update conversation pin.");
  }

  function toggleArchive() {
    return management.update({ archived: !isArchived }, "Could not archive conversation.");
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        data-testid="conversation-state"
        className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-2xs font-semibold ${STATE_BADGE_CLASSES[thread.state]}`}
      >
        {STATE_LABELS[thread.state]}
        {thread.model ? ` \u00b7 ${thread.model}` : ""}
      </span>
      {!isArchived && (
        <button
          type="button"
          onClick={() => {
            void togglePin();
          }}
          aria-pressed={isPinned}
          aria-label={isPinned ? "Unpin conversation" : "Pin conversation"}
          disabled={management.isUpdating}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs transition-colors disabled:opacity-50 ${
            isPinned
              ? "border-accent bg-accent-soft text-accent-ink"
              : "border-rule bg-paper text-ink-2 hover:bg-paper-3"
          }`}
        >
          <Pin size={ICON_SIZE} aria-hidden="true" />
          {isPinned ? "Pinned" : "Pin"}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          void toggleArchive();
        }}
        aria-label={isArchived ? "Unarchive conversation" : "Archive conversation"}
        disabled={management.isUpdating}
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        {isArchived ? (
          <>
            <ArchiveRestore size={ICON_SIZE} aria-hidden="true" />
            Unarchive
          </>
        ) : (
          <>
            <Archive size={ICON_SIZE} aria-hidden="true" />
            Archive
          </>
        )}
      </button>
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper px-2 py-0.5 text-2xs font-medium text-accent-ink hover:bg-paper-3"
        >
          Open in T3
          <ExternalLink size={ICON_SIZE} aria-hidden="true" />
        </a>
      )}
      <button
        type="button"
        onClick={onOpenDetails}
        aria-label="Show conversation details"
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 md:hidden"
      >
        <Info size={ICON_SIZE} aria-hidden="true" />
        Details
      </button>
      <button
        type="button"
        onClick={onToggleRail}
        aria-expanded={isRailOpen}
        aria-label={isRailOpen ? "Hide details panel" : "Show details panel"}
        className="hidden items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 md:inline-flex"
      >
        {isRailOpen ? <PanelRightClose size={ICON_SIZE} aria-hidden="true" /> : <PanelRightOpen size={ICON_SIZE} aria-hidden="true" />}
        {isRailOpen ? "Hide details" : "Details"}
      </button>
    </div>
  );
}
