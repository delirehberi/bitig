import { MessageSquarePlus } from "lucide-react";
import type { ProjectT3Thread, UpdateProjectT3ThreadInput } from "@bitig/core";
import {
  hasNonDefaultConversationFilters,
  isConversationUnread,
  type ConversationFilters,
  type ConversationRow,
  type ConversationSeenMap,
} from "./conversation-model";
import { ConversationListFilters } from "./ConversationListFilters";
import { ConversationListItem } from "./ConversationListItem";
import { useConversationRowMutations, type ConversationRowMutations } from "./useConversationRowMutations";

const ICON_SIZE = 13;

export interface ConversationListProps {
  readonly rows: readonly ConversationRow[];
  readonly totalCount: number;
  readonly filters: ConversationFilters;
  readonly onFiltersChange: (filters: ConversationFilters) => void;
  readonly activeThreadId: string | undefined;
  readonly seen: ConversationSeenMap;
  /** Shows each row's project chip; hidden when the list already belongs to one project. */
  readonly showProjectChip: boolean;
  readonly isNewActive: boolean;
  readonly onNew: () => void;
  /** Called when a conversation is opened, so an unsent new conversation is dropped. */
  readonly onSelect: () => void;
  readonly onUpdateThread: (row: ConversationRow, patch: UpdateProjectT3ThreadInput) => Promise<ProjectT3Thread>;
  readonly emptyMessage: string;
}

function isOnlyArchivedFilter(filters: ConversationFilters): boolean {
  return (
    filters.showArchived &&
    filters.query.trim() === "" &&
    filters.projectId === "all" &&
    filters.mode === "all" &&
    filters.state === "all"
  );
}

function resolveEmptyMessage(
  emptyMessage: string,
  totalCount: number,
  filters: ConversationFilters,
  hasActiveFilters: boolean,
): string {
  if (isOnlyArchivedFilter(filters)) {
    return "No archived conversations.";
  }
  if (totalCount > 0 && hasActiveFilters) {
    return "No conversations match these filters.";
  }
  return emptyMessage;
}

interface ConversationRowsListProps {
  readonly rows: readonly ConversationRow[];
  readonly activeThreadId: string | undefined;
  readonly seen: ConversationSeenMap;
  readonly showProjectChip: boolean;
  readonly onSelect: () => void;
  readonly mutations: ConversationRowMutations;
}

function ConversationRowsList({
  rows,
  activeThreadId,
  seen,
  showProjectChip,
  onSelect,
  mutations,
}: ConversationRowsListProps) {
  return (
    <ul aria-label="Conversation list" className="m-0 flex list-none flex-col gap-1 p-0">
      {rows.map((row) => {
        const isActive = row.thread.id === activeThreadId;
        const isUnread = !isActive && !row.thread.archivedAt && isConversationUnread(row.thread, seen);
        return (
          <ConversationListItem
            key={row.thread.id}
            row={row}
            isActive={isActive}
            isUnread={isUnread}
            isEditing={mutations.editingId === row.thread.id}
            editingDraft={mutations.editingDraft}
            isBusy={mutations.busyId === row.thread.id}
            showProjectChip={showProjectChip}
            onSelect={onSelect}
            onDraftChange={mutations.setEditingDraft}
            onStartRename={() => {
              mutations.startRename(row.thread);
            }}
            onCancelRename={mutations.cancelRename}
            onSubmitRename={() => {
              void mutations.submitRename(row);
            }}
            onTogglePin={() => {
              void mutations.togglePin(row);
            }}
            onToggleArchive={() => {
              void mutations.toggleArchive(row);
            }}
          />
        );
      })}
    </ul>
  );
}

/**
 * Conversations, pinned on top and newest activity first (#BIT-273). Supports inline title rename,
 * pin/unpin, archive/unarchive, and filters by mode, state, archived status, and title search.
 */
export function ConversationList(props: ConversationListProps) {
  const mutations = useConversationRowMutations(props.onUpdateThread);
  const hasActiveFilters = hasNonDefaultConversationFilters(props.filters);
  const emptyText = resolveEmptyMessage(props.emptyMessage, props.totalCount, props.filters, hasActiveFilters);

  return (
    <nav aria-label="Conversations" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
      <button
        type="button"
        onClick={props.onNew}
        aria-pressed={props.isNewActive}
        className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${
          props.isNewActive
            ? "border-accent bg-accent-soft text-accent-ink"
            : "border-rule bg-paper text-ink hover:bg-paper-3"
        }`}
      >
        <MessageSquarePlus size={ICON_SIZE} aria-hidden="true" />
        New conversation
      </button>

      <ConversationListFilters
        filters={props.filters}
        hasActiveFilters={hasActiveFilters}
        onFiltersChange={props.onFiltersChange}
      />

      {mutations.actionError && (
        <p
          role="alert"
          className="m-0 rounded-md border border-danger/30 bg-danger-soft px-2 py-1.5 text-2xs text-danger"
        >
          {mutations.actionError}
        </p>
      )}

      {props.rows.length === 0 ? (
        <p className="m-0 px-1 py-2 text-xs text-ink-3">{emptyText}</p>
      ) : (
        <ConversationRowsList
          rows={props.rows}
          activeThreadId={props.activeThreadId}
          seen={props.seen}
          showProjectChip={props.showProjectChip}
          onSelect={props.onSelect}
          mutations={mutations}
        />
      )}
    </nav>
  );
}
