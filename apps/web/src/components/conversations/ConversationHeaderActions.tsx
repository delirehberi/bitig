import {
  Archive,
  ArchiveRestore,
  ExternalLink,
  Info,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  ScrollText,
  Sparkles,
} from "lucide-react";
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
  readonly isRunLogOpen?: boolean | undefined;
  readonly onOpenRunLog?: (() => void) | undefined;
  /**
   * Sends the Distill follow-up, archiving once its reply arrives when `archive` is set (#BIT-276).
   * Absent for a conversation without a project, which has no tasks to draft into (#BIT-277).
   */
  readonly onDistill: ((archive: boolean) => Promise<ProjectT3Thread>) | undefined;
}

function canDistillThread(thread: ProjectT3Thread, hasDistill: boolean): boolean {
  if (!hasDistill || thread.archivedAt !== undefined || thread.distillRequestedAt !== undefined) {
    return false;
  }
  return thread.state !== "queued" && thread.state !== "working" && thread.state !== "offline";
}

function HeaderStatusBadges({ thread }: { readonly thread: ProjectT3Thread }) {
  return (
    <>
      <span
        data-testid="conversation-state"
        className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-2xs font-semibold ${STATE_BADGE_CLASSES[thread.state]}`}
      >
        {STATE_LABELS[thread.state]}
        {thread.model ? ` \u00b7 ${thread.model}` : ""}
      </span>
      {thread.distillRequestedAt !== undefined && (
        <span
          data-testid="conversation-distilling"
          role="status"
          className="inline-flex items-center rounded-pill border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-semibold text-ink-2"
        >
          Distilling{"\u2026"}
        </span>
      )}
    </>
  );
}

function DistillButtons({
  isUpdating,
  onDistill,
}: {
  readonly isUpdating: boolean;
  readonly onDistill: (archive: boolean) => void;
}) {
  return (
    <>
      <button
        type="button"
        onClick={() => {
          onDistill(false);
        }}
        disabled={isUpdating}
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        <Sparkles size={ICON_SIZE} aria-hidden="true" />
        Distill
      </button>
      <button
        type="button"
        onClick={() => {
          onDistill(true);
        }}
        disabled={isUpdating}
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        <Archive size={ICON_SIZE} aria-hidden="true" />
        Distill and archive
      </button>
    </>
  );
}

function PinAndArchiveButtons({
  thread,
  management,
}: {
  readonly thread: ProjectT3Thread;
  readonly management: ThreadManagement;
}) {
  const isPinned = Boolean(thread.pinnedAt);
  const isArchived = Boolean(thread.archivedAt);

  return (
    <>
      {!isArchived && (
        <button
          type="button"
          onClick={() => {
            void management.update({ pinned: !isPinned }, "Could not update conversation pin.");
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
          void management.update({ archived: !isArchived }, "Could not archive conversation.");
        }}
        aria-label={isArchived ? "Unarchive conversation" : "Archive conversation"}
        disabled={management.isUpdating}
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        {isArchived ? (
          <ArchiveRestore size={ICON_SIZE} aria-hidden="true" />
        ) : (
          <Archive size={ICON_SIZE} aria-hidden="true" />
        )}
        {isArchived ? "Unarchive" : "Archive"}
      </button>
    </>
  );
}

function DetailsToggleButtons({
  isRailOpen,
  onToggleRail,
  onOpenDetails,
}: {
  readonly isRailOpen: boolean;
  readonly onToggleRail: () => void;
  readonly onOpenDetails: () => void;
}) {
  return (
    <>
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
        {isRailOpen ? (
          <PanelRightClose size={ICON_SIZE} aria-hidden="true" />
        ) : (
          <PanelRightOpen size={ICON_SIZE} aria-hidden="true" />
        )}
        {isRailOpen ? "Hide details" : "Details"}
      </button>
    </>
  );
}

/** State badge, distill, pin, archive, run log, T3 link and details toggles of the open conversation. */
export function ConversationHeaderActions(props: ConversationHeaderActionsProps) {
  const { thread, management, link, isRailOpen, onToggleRail, onOpenDetails, isRunLogOpen, onOpenRunLog, onDistill } =
    props;

  function runDistill(archive: boolean) {
    void management.run(
      () => onDistill?.(archive) ?? Promise.reject(new Error("Distill is not available")),
      "Could not distill conversation.",
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <HeaderStatusBadges thread={thread} />
      {canDistillThread(thread, onDistill !== undefined) && (
        <DistillButtons isUpdating={management.isUpdating} onDistill={runDistill} />
      )}
      <PinAndArchiveButtons thread={thread} management={management} />
      {onOpenRunLog && (
        <button
          type="button"
          onClick={onOpenRunLog}
          aria-haspopup="dialog"
          aria-expanded={isRunLogOpen ?? false}
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3"
        >
          <ScrollText size={ICON_SIZE} aria-hidden="true" />
          Run log
        </button>
      )}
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
      <DetailsToggleButtons isRailOpen={isRailOpen} onToggleRail={onToggleRail} onOpenDetails={onOpenDetails} />
    </div>
  );
}
