import { useState } from "react";
import { Archive, ArchiveRestore, Check, MessageSquarePlus, Pencil, Pin, Search, X } from "lucide-react";
import {
  PROJECT_T3_THREAD_TITLE_MAX,
  type Project,
  type ProjectT3Thread,
  type UpdateProjectT3ThreadInput,
} from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../tasks/t3-run-state";
import {
  DEFAULT_CONVERSATION_FILTERS,
  errorMessage,
  hasNonDefaultConversationFilters,
  isConversationUnread,
  projectRouteKey,
  type ConversationFilters,
  type ConversationModeFilter,
  type ConversationRow,
  type ConversationSeenMap,
  type ConversationStateFilter,
} from "./conversation-model";

const ICON_SIZE = 13;
const ACTION_ICON_SIZE = 12;

export interface ConversationListProps {
  readonly rows: readonly ConversationRow[];
  readonly totalCount: number;
  readonly projects: readonly Project[];
  readonly filters: ConversationFilters;
  readonly onFiltersChange: (filters: ConversationFilters) => void;
  readonly activeThreadId: string | undefined;
  readonly seen: ConversationSeenMap;
  /** Shows each row's project chip and project filter; hidden when the list already belongs to one project. */
  readonly showProjectChip: boolean;
  readonly isNewActive: boolean;
  readonly onNew: () => void;
  /** Called when a conversation is opened, so an unsent new conversation is dropped. */
  readonly onSelect: () => void;
  readonly onUpdateThread: (
    row: ConversationRow,
    patch: UpdateProjectT3ThreadInput,
  ) => Promise<ProjectT3Thread>;
  readonly emptyMessage: string;
}

/**
 * Conversations, pinned on top and newest activity first (#BIT-273). Supports inline title rename,
 * pin/unpin, archive/unarchive, and filters by project, mode, state, archived status, and title search.
 */
export function ConversationList({
  rows,
  totalCount,
  projects,
  filters,
  onFiltersChange,
  activeThreadId,
  seen,
  showProjectChip,
  isNewActive,
  onNew,
  onSelect,
  onUpdateThread,
  emptyMessage,
}: ConversationListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const hasActiveFilters = hasNonDefaultConversationFilters(filters);

  function startRename(thread: ProjectT3Thread) {
    setActionError(null);
    setEditingId(thread.id);
    setEditingDraft(thread.title);
  }

  function cancelRename() {
    setEditingId(null);
    setEditingDraft("");
  }

  async function submitRename(row: ConversationRow) {
    const nextTitle = editingDraft.trim();
    if (!nextTitle) return;
    if (nextTitle === row.thread.title) {
      cancelRename();
      return;
    }
    setBusyId(row.thread.id);
    setActionError(null);
    try {
      await onUpdateThread(row, { title: nextTitle });
      cancelRename();
    } catch (err: unknown) {
      setActionError(errorMessage(err, "Could not rename conversation."));
    } finally {
      setBusyId(null);
    }
  }

  async function togglePin(row: ConversationRow) {
    setBusyId(row.thread.id);
    setActionError(null);
    try {
      await onUpdateThread(row, { pinned: !row.thread.pinnedAt });
    } catch (err: unknown) {
      setActionError(errorMessage(err, "Could not update conversation pin."));
    } finally {
      setBusyId(null);
    }
  }

  async function toggleArchive(row: ConversationRow) {
    setBusyId(row.thread.id);
    setActionError(null);
    try {
      await onUpdateThread(row, { archived: !row.thread.archivedAt });
      if (editingId === row.thread.id) {
        cancelRename();
      }
    } catch (err: unknown) {
      setActionError(errorMessage(err, "Could not archive conversation."));
    } finally {
      setBusyId(null);
    }
  }

  let resolvedEmptyMessage = emptyMessage;
  if (
    filters.showArchived &&
    filters.query.trim() === "" &&
    filters.projectId === "all" &&
    filters.mode === "all" &&
    filters.state === "all"
  ) {
    resolvedEmptyMessage = "No archived conversations.";
  } else if (totalCount > 0 && hasActiveFilters) {
    resolvedEmptyMessage = "No conversations match these filters.";
  }

  return (
    <nav aria-label="Conversations" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
      <button
        type="button"
        onClick={onNew}
        aria-pressed={isNewActive}
        className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${
          isNewActive ? "border-accent bg-accent-soft text-accent-ink" : "border-rule bg-paper text-ink hover:bg-paper-3"
        }`}
      >
        <MessageSquarePlus size={ICON_SIZE} aria-hidden="true" />
        New conversation
      </button>

      <div className="flex flex-col gap-1.5 border-b border-rule pb-2">
        <div className="relative flex items-center">
          <Search size={12} aria-hidden="true" className="pointer-events-none absolute left-2 text-ink-3" />
          <input
            type="search"
            aria-label="Search conversations"
            placeholder="Search titles…"
            value={filters.query}
            onChange={(event) => {
              onFiltersChange({ ...filters, query: event.target.value });
            }}
            className="w-full rounded-md border border-rule bg-paper py-1 pl-6 pr-2 text-xs text-ink placeholder:text-ink-3"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {showProjectChip && projects.length > 0 && (
            <select
              aria-label="Filter by project"
              value={filters.projectId}
              onChange={(event) => {
                onFiltersChange({ ...filters, projectId: event.target.value });
              }}
              className="max-w-full rounded-md border border-rule bg-paper px-1.5 py-1 text-2xs text-ink-2"
            >
              <option value="all">All projects</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Filter by mode"
            value={filters.mode}
            onChange={(event) => {
              onFiltersChange({ ...filters, mode: event.target.value as ConversationModeFilter });
            }}
            className="rounded-md border border-rule bg-paper px-1.5 py-1 text-2xs text-ink-2"
          >
            <option value="all">All modes</option>
            <option value="planning">Planning</option>
            <option value="work">Work</option>
          </select>

          <select
            aria-label="Filter by state"
            value={filters.state}
            onChange={(event) => {
              onFiltersChange({ ...filters, state: event.target.value as ConversationStateFilter });
            }}
            className="rounded-md border border-rule bg-paper px-1.5 py-1 text-2xs text-ink-2"
          >
            <option value="all">All states</option>
            <option value="working">Working</option>
            <option value="waiting">Waiting for you</option>
            <option value="idle">Idle</option>
          </select>

          <button
            type="button"
            aria-pressed={filters.showArchived}
            onClick={() => {
              onFiltersChange({ ...filters, showArchived: !filters.showArchived });
            }}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs font-medium transition-colors ${
              filters.showArchived
                ? "border-accent bg-accent-soft text-accent-ink"
                : "border-rule bg-paper text-ink-2 hover:bg-paper-3"
            }`}
          >
            <Archive size={11} aria-hidden="true" />
            Archived
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                onFiltersChange(DEFAULT_CONVERSATION_FILTERS);
              }}
              className="rounded-md px-1.5 py-1 text-2xs text-ink-3 hover:text-ink"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <p role="alert" className="m-0 rounded-md border border-danger/30 bg-danger-soft px-2 py-1.5 text-2xs text-danger">
          {actionError}
        </p>
      )}

      {rows.length === 0 ? (
        <p className="m-0 px-1 py-2 text-xs text-ink-3">{resolvedEmptyMessage}</p>
      ) : (
        <ul aria-label="Conversation list" className="m-0 flex list-none flex-col gap-1 p-0">
          {rows.map((row) => {
            const { thread, project } = row;
            const isActive = thread.id === activeThreadId;
            const isArchived = Boolean(thread.archivedAt);
            const isPinned = Boolean(thread.pinnedAt);
            const isUnread = !isActive && !isArchived && isConversationUnread(thread, seen);
            const isEditing = editingId === thread.id;
            const isBusy = busyId === thread.id;

            return (
              <li
                key={thread.id}
                className={`group flex flex-col gap-1 rounded-md border px-2.5 py-2 transition-colors ${
                  isActive ? "border-rule bg-paper shadow-xs" : "border-transparent hover:bg-paper-3"
                }`}
              >
                {isEditing ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void submitRename(row);
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      aria-label={`Edit title for ${thread.title}`}
                      value={editingDraft}
                      maxLength={PROJECT_T3_THREAD_TITLE_MAX}
                      disabled={isBusy}
                      autoFocus
                      onChange={(event) => {
                        setEditingDraft(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault();
                          cancelRename();
                        }
                      }}
                      className="min-w-0 flex-1 rounded-sm border border-rule bg-paper px-1.5 py-0.5 text-xs text-ink"
                    />
                    <button
                      type="submit"
                      aria-label="Save title"
                      disabled={isBusy || editingDraft.trim() === ""}
                      className="inline-flex items-center justify-center rounded-sm border border-rule bg-paper p-1 text-ink-2 hover:bg-paper-3 disabled:opacity-50"
                    >
                      <Check size={ACTION_ICON_SIZE} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel rename"
                      disabled={isBusy}
                      onClick={cancelRename}
                      className="inline-flex items-center justify-center rounded-sm border border-rule bg-paper p-1 text-ink-3 hover:text-ink"
                    >
                      <X size={ACTION_ICON_SIZE} aria-hidden="true" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-start justify-between gap-1.5">
                    <Link
                      href={hrefFor({
                        name: "project_conversations",
                        projectKey: projectRouteKey(project),
                        threadId: thread.id,
                      })}
                      aria-current={isActive ? "page" : undefined}
                      onClick={onSelect}
                      className="flex min-w-0 flex-1 flex-col gap-1.5"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {isUnread && (
                          <span
                            role="img"
                            aria-label="Unread"
                            className="inline-block size-1.5 shrink-0 rounded-full bg-accent"
                          />
                        )}
                        {isPinned && (
                          <span role="img" aria-label="Pinned" className="inline-flex shrink-0 text-accent-ink">
                            <Pin size={11} aria-hidden="true" />
                          </span>
                        )}
                        <span className={`truncate text-xs text-ink ${isUnread ? "font-bold" : "font-semibold"}`}>
                          {thread.title}
                        </span>
                      </span>
                      {thread.distillSummary !== undefined && (
                        <span className="line-clamp-2 text-2xs text-ink-2">{thread.distillSummary}</span>
                      )}
                      <span className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-3">
                        {showProjectChip && (
                          <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2">
                            {project.key ?? project.name}
                          </span>
                        )}
                        {thread.mode === "planning" && (
                          <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 text-ink-2">
                            Planning
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center rounded-pill border px-1.5 py-0.5 font-semibold ${STATE_BADGE_CLASSES[thread.state]}`}
                        >
                          {STATE_LABELS[thread.state]}
                        </span>
                        {isArchived && (
                          <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 text-ink-3">
                            Archived
                          </span>
                        )}
                        <time dateTime={thread.updatedAt} title={formatFullTimestamp(thread.updatedAt)}>
                          {formatTimeAgo(thread.updatedAt)}
                        </time>
                      </span>
                    </Link>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {!isArchived && (
                        <button
                          type="button"
                          aria-label={isPinned ? `Unpin ${thread.title}` : `Pin ${thread.title}`}
                          aria-pressed={isPinned}
                          disabled={isBusy}
                          onClick={() => {
                            void togglePin(row);
                          }}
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
                        onClick={() => {
                          startRename(thread);
                        }}
                        className="inline-flex items-center justify-center rounded-sm p-1 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50"
                      >
                        <Pencil size={ACTION_ICON_SIZE} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={isArchived ? `Unarchive ${thread.title}` : `Archive ${thread.title}`}
                        disabled={isBusy}
                        onClick={() => {
                          void toggleArchive(row);
                        }}
                        className="inline-flex items-center justify-center rounded-sm p-1 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50"
                      >
                        {isArchived ? (
                          <ArchiveRestore size={ACTION_ICON_SIZE} aria-hidden="true" />
                        ) : (
                          <Archive size={ACTION_ICON_SIZE} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
