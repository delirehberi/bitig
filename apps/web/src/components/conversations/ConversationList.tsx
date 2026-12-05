import { MessageSquarePlus } from "lucide-react";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../tasks/t3-run-state";
import { isConversationUnread, projectRouteKey, type ConversationRow, type ConversationSeenMap } from "./conversation-model";

const ICON_SIZE = 13;

export interface ConversationListProps {
  readonly rows: readonly ConversationRow[];
  readonly activeThreadId: string | undefined;
  readonly seen: ConversationSeenMap;
  /** Shows each row's project chip; hidden when the list already belongs to one project. */
  readonly showProjectChip: boolean;
  readonly isNewActive: boolean;
  readonly onNew: () => void;
  /** Called when a conversation is opened, so an unsent new conversation is dropped. */
  readonly onSelect: () => void;
  readonly emptyMessage: string;
}

/**
 * Conversations, newest activity first. Each row links to its project-scoped URL, so a conversation
 * reopened from the list is the same screen as a deep link (#BIT-272).
 */
export function ConversationList({
  rows,
  activeThreadId,
  seen,
  showProjectChip,
  isNewActive,
  onNew,
  onSelect,
  emptyMessage,
}: ConversationListProps) {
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

      {rows.length === 0 ? (
        <p className="m-0 px-1 py-2 text-xs text-ink-3">{emptyMessage}</p>
      ) : (
        <ul aria-label="Conversation list" className="m-0 flex list-none flex-col gap-1 p-0">
          {rows.map(({ thread, project }) => {
            const isActive = thread.id === activeThreadId;
            const isUnread = !isActive && isConversationUnread(thread, seen);
            return (
              <li key={thread.id}>
                <Link
                  href={hrefFor({ name: "project_conversations", projectKey: projectRouteKey(project), threadId: thread.id })}
                  aria-current={isActive ? "page" : undefined}
                  onClick={onSelect}
                  className={`flex flex-col gap-1.5 rounded-md border px-2.5 py-2 transition-colors ${
                    isActive ? "border-rule bg-paper shadow-xs" : "border-transparent hover:bg-paper-3"
                  }`}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      {isUnread && (
                        <span
                          role="img"
                          aria-label="Unread"
                          className="inline-block size-1.5 shrink-0 rounded-full bg-accent"
                        />
                      )}
                      <span className={`truncate text-xs text-ink ${isUnread ? "font-bold" : "font-semibold"}`}>
                        {thread.title}
                      </span>
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-3">
                    {showProjectChip && (
                      <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2">
                        {project.key ?? project.name}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center rounded-pill border px-1.5 py-0.5 font-semibold ${STATE_BADGE_CLASSES[thread.state]}`}
                    >
                      {STATE_LABELS[thread.state]}
                    </span>
                    <time dateTime={thread.updatedAt} title={formatFullTimestamp(thread.updatedAt)}>
                      {formatTimeAgo(thread.updatedAt)}
                    </time>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
