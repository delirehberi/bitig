import { Archive, ArchiveRestore, Check, Pencil, Pin, X } from "lucide-react";
import { PROJECT_T3_THREAD_TITLE_MAX, type ProjectT3Thread } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../tasks/t3-run-state";
import { conversationHref, type ConversationRow } from "./conversation-model";

const ACTION_ICON_SIZE = 12;

interface ConversationRenameFormProps {
  readonly threadTitle: string;
  readonly draft: string;
  readonly isBusy: boolean;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}

function ConversationRenameForm(props: ConversationRenameFormProps) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
      className="flex items-center gap-1"
    >
      <input
        type="text"
        aria-label={`Edit title for ${props.threadTitle}`}
        value={props.draft}
        maxLength={PROJECT_T3_THREAD_TITLE_MAX}
        disabled={props.isBusy}
        autoFocus
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onCancel();
          }
        }}
        className="min-w-0 flex-1 rounded-sm border border-rule bg-paper px-1.5 py-0.5 text-xs text-ink"
      />
      <button
        type="submit"
        aria-label="Save title"
        disabled={props.isBusy || props.draft.trim() === ""}
        className="inline-flex items-center justify-center rounded-sm border border-rule bg-paper p-1 text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        <Check size={ACTION_ICON_SIZE} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Cancel rename"
        disabled={props.isBusy}
        onClick={props.onCancel}
        className="inline-flex items-center justify-center rounded-sm border border-rule bg-paper p-1 text-ink-3 hover:text-ink"
      >
        <X size={ACTION_ICON_SIZE} aria-hidden="true" />
      </button>
    </form>
  );
}

function ConversationRowMeta({
  row,
  showProjectChip,
  isArchived,
}: {
  readonly row: ConversationRow;
  readonly showProjectChip: boolean;
  readonly isArchived: boolean;
}) {
  const { thread, project } = row;
  const projectLabel = project ? (project.key ?? project.name) : "No project";

  return (
    <span className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-3">
      {showProjectChip && (
        <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2">
          {projectLabel}
        </span>
      )}
      {thread.mode === "planning" && (
        <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 text-ink-2">Planning</span>
      )}
      <span
        className={`inline-flex items-center rounded-pill border px-1.5 py-0.5 font-semibold ${STATE_BADGE_CLASSES[thread.state]}`}
      >
        {STATE_LABELS[thread.state]}
      </span>
      {isArchived && (
        <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 text-ink-3">Archived</span>
      )}
      <time dateTime={thread.updatedAt} title={formatFullTimestamp(thread.updatedAt)}>
        {formatTimeAgo(thread.updatedAt)}
      </time>
    </span>
  );
}

interface ConversationRowActionsProps {
  readonly thread: ProjectT3Thread;
  readonly isPinned: boolean;
  readonly isArchived: boolean;
  readonly isBusy: boolean;
  readonly onTogglePin: () => void;
  readonly onStartRename: () => void;
  readonly onToggleArchive: () => void;
}

function ConversationRowActions(props: ConversationRowActionsProps) {
  const { thread, isPinned, isArchived, isBusy } = props;
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {!isArchived && (
        <button
          type="button"
          aria-label={isPinned ? `Unpin ${thread.title}` : `Pin ${thread.title}`}
          aria-pressed={isPinned}
          disabled={isBusy}
          onClick={props.onTogglePin}
          className={`inline-flex items-center justify-center rounded-sm p-1 transition-colors disabled:opacity-50 ${
            isPinned ? "text-accent-ink hover:bg-paper-2" : "text-ink-3 hover:bg-paper-2 hover:text-ink"
          }`}
        >
          <Pin size={ACTION_ICON_SIZE} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        aria-label={`Rename ${thread.title}`}
        disabled={isBusy}
        onClick={props.onStartRename}
        className="inline-flex items-center justify-center rounded-sm p-1 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50"
      >
        <Pencil size={ACTION_ICON_SIZE} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={isArchived ? `Unarchive ${thread.title}` : `Archive ${thread.title}`}
        disabled={isBusy}
        onClick={props.onToggleArchive}
        className="inline-flex items-center justify-center rounded-sm p-1 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50"
      >
        {isArchived ? (
          <ArchiveRestore size={ACTION_ICON_SIZE} aria-hidden="true" />
        ) : (
          <Archive size={ACTION_ICON_SIZE} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

interface ConversationRowLinkProps {
  readonly row: ConversationRow;
  readonly isActive: boolean;
  readonly isUnread: boolean;
  readonly isPinned: boolean;
  readonly isArchived: boolean;
  readonly showProjectChip: boolean;
  readonly onSelect: () => void;
}

function ConversationRowLink(props: ConversationRowLinkProps) {
  const { row, isActive, isUnread, isPinned, isArchived, showProjectChip, onSelect } = props;
  const { thread } = row;
  return (
    <Link
      href={conversationHref(row)}
      aria-current={isActive ? "page" : undefined}
      onClick={onSelect}
      className="flex min-w-0 flex-1 flex-col gap-1.5"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {isUnread && (
          <span role="img" aria-label="Unread" className="inline-block size-1.5 shrink-0 rounded-full bg-accent" />
        )}
        {isPinned && (
          <span role="img" aria-label="Pinned" className="inline-flex shrink-0 text-accent-ink">
            <Pin size={11} aria-hidden="true" />
          </span>
        )}
        <span className={`truncate text-xs text-ink ${isUnread ? "font-bold" : "font-semibold"}`}>{thread.title}</span>
      </span>
      {thread.distillSummary !== undefined && (
        <span className="line-clamp-2 text-2xs text-ink-2">{thread.distillSummary}</span>
      )}
      <ConversationRowMeta row={row} showProjectChip={showProjectChip} isArchived={isArchived} />
    </Link>
  );
}

interface ConversationListItemProps {
  readonly row: ConversationRow;
  readonly isActive: boolean;
  readonly isUnread: boolean;
  readonly isEditing: boolean;
  readonly editingDraft: string;
  readonly isBusy: boolean;
  readonly showProjectChip: boolean;
  readonly onSelect: () => void;
  readonly onDraftChange: (value: string) => void;
  readonly onStartRename: () => void;
  readonly onCancelRename: () => void;
  readonly onSubmitRename: () => void;
  readonly onTogglePin: () => void;
  readonly onToggleArchive: () => void;
}

export function ConversationListItem(props: ConversationListItemProps) {
  const { thread } = props.row;
  const isArchived = Boolean(thread.archivedAt);
  const isPinned = Boolean(thread.pinnedAt);

  return (
    <li
      className={`group flex flex-col gap-1 rounded-md border px-2.5 py-2 transition-colors ${
        props.isActive ? "border-rule bg-paper shadow-xs" : "border-transparent hover:bg-paper-3"
      }`}
    >
      {props.isEditing ? (
        <ConversationRenameForm
          threadTitle={thread.title}
          draft={props.editingDraft}
          isBusy={props.isBusy}
          onChange={props.onDraftChange}
          onSubmit={props.onSubmitRename}
          onCancel={props.onCancelRename}
        />
      ) : (
        <div className="flex items-start justify-between gap-1.5">
          <ConversationRowLink
            row={props.row}
            isActive={props.isActive}
            isUnread={props.isUnread}
            isPinned={isPinned}
            isArchived={isArchived}
            showProjectChip={props.showProjectChip}
            onSelect={props.onSelect}
          />
          <ConversationRowActions
            thread={thread}
            isPinned={isPinned}
            isArchived={isArchived}
            isBusy={props.isBusy}
            onTogglePin={props.onTogglePin}
            onStartRename={props.onStartRename}
            onToggleArchive={props.onToggleArchive}
          />
        </div>
      )}
    </li>
  );
}
