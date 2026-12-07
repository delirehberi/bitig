import { Bot, Calendar, Clock, MessageSquare, Paperclip } from "lucide-react";
import { TASK_STATUSES, formatDuration, getTaskTiming, type Task, type TaskStatus } from "@bitig/core";
import { ChecklistProgressBadge, CurrentChecklistStep } from "./Checklist";
import { BlockedBadge } from "./Blocked";

function getLastActor(task: Task): string | undefined {
  if (task.updatedBy) return task.updatedBy;
  if (task.completedBy) return task.completedBy;
  if (task.startedBy) return task.startedBy;
  if (task.createdBy) return task.createdBy;
  return task.activity?.at(-1)?.actor;
}

interface CountIconBadgeProps {
  readonly count: number;
  readonly singular: string;
  readonly plural: string;
  readonly icon: "comment" | "attachment";
}

function CountIconBadge({ count, singular, plural, icon }: CountIconBadgeProps) {
  if (count <= 0) return null;
  const Icon = icon === "comment" ? MessageSquare : Paperclip;
  return (
    <div
      className="flex items-center gap-1 font-mono text-2xs"
      title={`${String(count)} ${count === 1 ? singular : plural}`}
    >
      <Icon size={12} aria-hidden="true" />
      <span>{count}</span>
    </div>
  );
}

function TaskCardMeta({ task }: { readonly task: Task }) {
  const hasTime = task.startedAt !== undefined || task.completedAt !== undefined;
  const spentMs = hasTime ? getTaskTiming(task).spentMs : undefined;
  const actor = getLastActor(task);

  return (
    <div className="flex items-center gap-2">
      {task.dueDate && (
        <div className="flex items-center gap-1 font-mono text-2xs">
          <Calendar size={12} />
          <span>{task.dueDate}</span>
        </div>
      )}
      {spentMs !== undefined && (
        <div className="flex items-center gap-1 font-mono text-2xs" title="Time spent">
          <Clock size={12} aria-hidden="true" />
          <span>{formatDuration(spentMs)}</span>
        </div>
      )}
      {actor !== undefined && (
        <div
          className="flex items-center gap-1 rounded-pill bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-2"
          title={`Last touched by ${actor}`}
        >
          <Bot size={11} aria-hidden="true" />
          <span>{actor}</span>
        </div>
      )}
      <ChecklistProgressBadge checklist={task.checklist} />
      <CurrentChecklistStep checklist={task.checklist} />
      <BlockedBadge task={task} />
      <CountIconBadge count={task.commentCount ?? 0} singular="comment" plural="comments" icon="comment" />
      <CountIconBadge count={task.attachmentCount ?? 0} singular="attachment" plural="attachments" icon="attachment" />
    </div>
  );
}

interface TaskCardFooterProps {
  readonly task: Task;
  readonly isArchived: boolean;
  readonly onMoveToBacklog?: ((task: Task) => void) | undefined;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
}

export function TaskCardFooter({ task, isArchived, onMoveToBacklog, onStatusChange }: TaskCardFooterProps) {
  return (
    <div
      className={`mt-4 items-center justify-between border-t border-rule pt-2.5 text-xs text-ink-3 ${isArchived ? "hidden group-hover:flex" : "flex"}`}
    >
      <TaskCardMeta task={task} />
      {task.pendingApproval !== true && onMoveToBacklog && (
        <button
          type="button"
          onClick={() => {
            onMoveToBacklog(task);
          }}
          className="rounded-md border border-rule px-2 py-1 text-2xs font-semibold text-ink focus-visible:outline-focus"
        >
          Move to Backlog
        </button>
      )}
      <select
        value={task.status}
        onChange={(e) => {
          onStatusChange(task, e.target.value as TaskStatus);
        }}
        aria-label="Change status"
        className="rounded-md border border-rule bg-paper-2 px-2 py-1 text-2xs font-semibold text-ink focus-visible:outline-focus"
      >
        {TASK_STATUSES.map((s) => (
          <option key={s} value={s}>
            {s.replace("_", " ")}
          </option>
        ))}
      </select>
    </div>
  );
}
