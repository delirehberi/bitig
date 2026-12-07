import type { Task, TaskActivityEntry } from "@bitig/core";
import { Archive, Bot, CheckCircle2, Edit2, Trash2 } from "lucide-react";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { formatActivityAction } from "./helpers";
import type { TaskDetailModalProps } from "./types";

interface ModalActivitySectionProps {
  readonly activity: readonly TaskActivityEntry[] | undefined;
}

export function ModalActivitySection({ activity }: ModalActivitySectionProps) {
  if (!activity || activity.length === 0) return null;

  return (
    <section aria-labelledby="task-detail-activity" className="mb-5">
      <h3
        id="task-detail-activity"
        className="m-0 mb-2 flex items-center gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3"
      >
        <Bot size={12} aria-hidden="true" />
        Activity ({String(activity.length)})
      </h3>
      <ol className="m-0 flex list-none flex-col gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-2">
        {activity.map((entry, idx) => (
          <li
            key={`${entry.timestamp}-${entry.actor}-${entry.action}-${String(idx)}`}
            className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2"
          >
            <span className="inline-flex items-center gap-1.5">
              <Bot size={11} aria-hidden="true" className="shrink-0 text-ink-3" />
              <span className="font-semibold text-ink">{entry.actor}</span>
              <span>{formatActivityAction(entry)}</span>
            </span>
            <time
              dateTime={entry.timestamp}
              title={formatFullTimestamp(entry.timestamp)}
              className="font-mono text-2xs text-ink-3"
            >
              {formatTimeAgo(entry.timestamp)}
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface SecondaryFooterActionsProps {
  readonly task: Task;
  readonly isDone: boolean;
  readonly modal: TaskDetailModalProps;
}

function SecondaryFooterActions({ task, isDone, modal }: SecondaryFooterActionsProps) {
  const { onMoveToBacklog, onComplete, onArchive } = modal;
  return (
    <>
      {task.pendingApproval !== true && onMoveToBacklog && (
        <button
          type="button"
          onClick={() => {
            onMoveToBacklog(task);
          }}
          className="rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 focus-visible:outline-focus"
        >
          Move to Backlog
        </button>
      )}
      {!isDone && (
        <button
          type="button"
          onClick={() => {
            onComplete(task);
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <CheckCircle2 size={14} aria-hidden="true" />
          Complete
        </button>
      )}
      {task.status !== "archived" && onArchive && (
        <button
          type="button"
          onClick={() => {
            onArchive(task);
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          <Archive size={14} aria-hidden="true" />
          Archive
        </button>
      )}
    </>
  );
}

interface ModalActionFooterProps {
  readonly task: Task;
  readonly isDone: boolean;
  readonly modal: TaskDetailModalProps;
}

export function ModalActionFooter({ task, isDone, modal }: ModalActionFooterProps) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule pt-4">
      <button
        type="button"
        onClick={() => {
          modal.onDelete(task);
        }}
        className="mr-auto inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
      >
        <Trash2 size={14} aria-hidden="true" />
        Delete
      </button>
      <SecondaryFooterActions task={task} isDone={isDone} modal={modal} />
      <button
        type="button"
        onClick={() => {
          modal.onEdit(task);
        }}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-opacity hover:opacity-90"
      >
        <Edit2 size={14} aria-hidden="true" />
        Edit
      </button>
    </div>
  );
}
