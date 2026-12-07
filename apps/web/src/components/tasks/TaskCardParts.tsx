import {
  Bot,
  Calendar,
  Clock,
  CornerDownRight,
  Edit2,
  GripVertical,
  MessageSquare,
  Paperclip,
  Trash2,
} from "lucide-react";
import {
  TASK_STATUSES,
  formatDuration,
  getTaskTiming,
  type Project,
  type Task,
  type TaskLinkSummary,
  type TaskPriority,
  type TaskStatus,
  type UmbrellaProgressSummary,
} from "@bitig/core";
import { ChecklistProgressBadge, CurrentChecklistStep } from "./Checklist";
import { BlockedBadge } from "./Blocked";
import { TaskBasketToggle } from "./TaskBasketToggle";
import { TaskCode } from "./TaskCode";
import { RunLevelChip } from "./RunLevelChip";
import { UmbrellaProgressBadge } from "./UmbrellaProgressBadge";
import { TaskRunBadge } from "./TaskRunBadge";
import type { taskRunBadge } from "./task-run-liveness";
import { useRunProfiles } from "../../domain/run-profiles";
import type { FeedbackTaskControls } from "./feedback-task-controls";

type RunBadge = ReturnType<typeof taskRunBadge>;

const PRIORITY_BADGES: Record<TaskPriority, string> = {
  urgent: "bg-danger-soft text-danger border-danger/30 font-bold",
  high: "bg-accent-soft text-accent-ink border-accent/30 font-semibold",
  medium: "bg-rule-strong text-ink border-rule",
  low: "bg-paper-3 text-ink-2 border-rule",
  trivial: "bg-paper-3 text-ink-3 border-rule",
};

const ICON_SIZE = 14;

function ParentTaskChip({
  parentTask,
  onViewParent,
}: {
  readonly parentTask: TaskLinkSummary | null | undefined;
  readonly onViewParent?: (() => void) | undefined;
}) {
  if (!parentTask) return null;
  const label = parentTask.code ?? parentTask.title;
  const title = parentTask.code ? `In ${parentTask.code}: ${parentTask.title}` : `In ${parentTask.title}`;

  if (onViewParent) {
    return (
      <button
        type="button"
        data-testid="parent-task-chip"
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          onViewParent();
        }}
        className="inline-flex max-w-[160px] cursor-pointer items-center gap-1 rounded-pill border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2 transition-colors hover:border-rule-strong hover:text-ink focus-visible:outline-focus"
      >
        <CornerDownRight size={10} aria-hidden="true" className="shrink-0 text-ink-3" />
        <span className="truncate">in {label}</span>
      </button>
    );
  }

  return (
    <span
      data-testid="parent-task-chip"
      title={title}
      className="inline-flex max-w-[160px] items-center gap-1 rounded-pill border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2"
    >
      <CornerDownRight size={10} aria-hidden="true" className="shrink-0 text-ink-3" />
      <span className="truncate">in {label}</span>
    </span>
  );
}

function ReorderHandleButton({
  task,
  onReorder,
}: {
  readonly task: Task;
  readonly onReorder: (direction: -1 | 1) => void;
}) {
  return (
    <button
      type="button"
      data-reorder-handle={task.id}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        onReorder(e.key === "ArrowUp" ? -1 : 1);
      }}
      title="Drag to reorder, or focus and press the arrow keys"
      aria-label={`Reorder ${task.title}`}
      className="cursor-grab rounded-md p-1 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus active:cursor-grabbing"
    >
      <GripVertical size={ICON_SIZE} />
    </button>
  );
}

function TaskCardActions({
  task,
  onReorder,
  onEdit,
  onDelete,
}: {
  readonly task: Task;
  readonly onReorder?: ((direction: -1 | 1) => void) | undefined;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
}) {
  return (
    <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100">
      {onReorder && <ReorderHandleButton task={task} onReorder={onReorder} />}
      <button
        type="button"
        onClick={() => {
          onEdit(task);
        }}
        title="Edit task"
        aria-label={`Edit ${task.title}`}
        className="rounded-md p-1 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
      >
        <Edit2 size={ICON_SIZE} />
      </button>
      <button
        type="button"
        onClick={() => {
          onDelete(task);
        }}
        title="Delete task"
        aria-label={`Delete ${task.title}`}
        className="rounded-md p-1 text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-focus"
      >
        <Trash2 size={ICON_SIZE} />
      </button>
    </div>
  );
}

interface TaskCardHeaderProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly showProject: boolean;
  readonly reviewControls: FeedbackTaskControls | null;
  readonly parentTask: TaskLinkSummary | null | undefined;
  readonly onViewParent?: (() => void) | undefined;
  readonly umbrellaProgress?: UmbrellaProgressSummary | undefined;
  readonly runBadge: RunBadge;
  readonly effectiveNow: Date;
  readonly onReorder?: ((direction: -1 | 1) => void) | undefined;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
}

export function TaskCardHeader(props: TaskCardHeaderProps) {
  const {
    task,
    project,
    showProject,
    reviewControls,
    parentTask,
    onViewParent,
    umbrellaProgress,
    runBadge,
    effectiveNow,
  } = props;
  const runProfiles = useRunProfiles();

  return (
    <div className="flex items-start justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {reviewControls && (
          <input
            type="checkbox"
            checked={reviewControls.selectedIds.has(task.id)}
            onChange={() => {
              reviewControls.onToggleSelect(task);
            }}
            aria-label={`Select ${task.title} for a bulk action`}
            className="size-4 accent-accent focus-visible:outline-focus"
          />
        )}
        <TaskBasketToggle task={task} project={project} />
        <TaskCode task={task} project={project} />
        <ParentTaskChip parentTask={parentTask} onViewParent={onViewParent} />
        {showProject && project && (
          <span className="rounded-md bg-paper-2 px-2 py-0.5 text-2xs font-semibold text-ink-2">{project.name}</span>
        )}
        {task.priority && (
          <span
            className={`rounded-pill border px-2 py-0.5 text-2xs uppercase tracking-wider ${PRIORITY_BADGES[task.priority]}`}
          >
            {task.priority}
          </span>
        )}
        {reviewControls && (
          <span className="rounded-pill border border-dashed border-rule-strong bg-paper-3 px-2 py-0.5 text-2xs font-semibold text-ink">
            Feedback
          </span>
        )}
        <RunLevelChip profile={runProfiles.profileFor(task.id)} levels={runProfiles.levels} />
        <UmbrellaProgressBadge progress={umbrellaProgress} />
        {runBadge !== undefined && <TaskRunBadge badge={runBadge} now={effectiveNow} />}
      </div>

      <TaskCardActions task={task} onReorder={props.onReorder} onEdit={props.onEdit} onDelete={props.onDelete} />
    </div>
  );
}

function getLastActor(task: Task): string | undefined {
  if (task.updatedBy) return task.updatedBy;
  if (task.completedBy) return task.completedBy;
  if (task.startedBy) return task.startedBy;
  if (task.createdBy) return task.createdBy;
  return task.activity?.at(-1)?.actor;
}

function CountIconBadge({
  count,
  singular,
  plural,
  icon,
}: {
  readonly count: number;
  readonly singular: string;
  readonly plural: string;
  readonly icon: "comment" | "attachment";
}) {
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

export function TaskCardFooter({
  task,
  isArchived,
  onMoveToBacklog,
  onStatusChange,
}: {
  readonly task: Task;
  readonly isArchived: boolean;
  readonly onMoveToBacklog?: ((task: Task) => void) | undefined;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
}) {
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
