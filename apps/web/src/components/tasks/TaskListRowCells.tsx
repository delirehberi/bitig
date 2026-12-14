import {
  Bot,
  CheckCircle2,
  Circle,
  Clock,
  CornerDownRight,
  Edit2,
  MessageSquare,
  Paperclip,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  formatDuration,
  getTaskTiming,
  type Project,
  type Task,
  type TaskLinkSummary,
  type TaskPriority,
  type TaskStatus,
  type UmbrellaProgressSummary,
} from "@bitig/core";
import { ChecklistProgressBadge } from "./Checklist";
import { ApprovalBadge } from "./Approval";
import { NeedsHumanBadge } from "./NeedsHuman";
import { BlockedBadge } from "./Blocked";
import { StalledBadge } from "./StalledStatus";
import { UmbrellaProgressBadge } from "./UmbrellaProgressBadge";
import { TaskRunBadge } from "./TaskRunBadge";
import type { taskRunBadge } from "./task-run-liveness";
import { useWorkStallsContext } from "../../domain/work-stalls-context";

type RunBadge = ReturnType<typeof taskRunBadge>;

const PRIORITY_BADGES: Record<TaskPriority, string> = {
  urgent: "bg-danger-soft text-danger border-danger/30 font-bold",
  high: "bg-accent-soft text-accent-ink border-accent/30 font-semibold",
  medium: "bg-rule-strong text-ink border-rule",
  low: "bg-paper-3 text-ink-2 border-rule",
  trivial: "bg-paper-3 text-ink-3 border-rule",
};

const ICON_SIZE = 14;

function getLastActor(task: Task): string | undefined {
  return task.updatedBy ?? task.completedBy ?? task.startedBy ?? task.createdBy ?? task.activity?.at(-1)?.actor;
}

function getSpentMs(task: Task): number | undefined {
  if (task.startedAt === undefined && task.completedAt === undefined) return undefined;
  return getTaskTiming(task).spentMs;
}

interface ParentRowChipProps {
  readonly parentLink: TaskLinkSummary | null;
  readonly parentEntity: Task | undefined;
  readonly onView: (task: Task) => void;
}

export function ParentRowChip({ parentLink, parentEntity, onView }: ParentRowChipProps) {
  if (!parentLink) return null;
  const prefix = parentLink.code ? `${parentLink.code} ` : "";
  const title = `Parent: ${prefix}${parentLink.title}`;
  const label = parentLink.code ?? parentLink.title;

  if (parentEntity) {
    return (
      <button
        type="button"
        data-testid="parent-task-chip"
        onClick={() => {
          onView(parentEntity);
        }}
        title={title}
        className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper-2 px-2 py-0.5 font-mono text-2xs font-semibold text-ink-2 transition-colors hover:border-rule-strong hover:text-ink focus-visible:outline-focus"
      >
        <CornerDownRight size={10} aria-hidden="true" />
        <span>in {label}</span>
      </button>
    );
  }
  return (
    <span
      data-testid="parent-task-chip"
      title={title}
      className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper-2 px-2 py-0.5 font-mono text-2xs font-semibold text-ink-2"
    >
      <CornerDownRight size={10} aria-hidden="true" />
      <span>in {label}</span>
    </span>
  );
}

function CountPill({
  count,
  singular,
  plural,
  kind,
}: {
  readonly count: number;
  readonly singular: string;
  readonly plural: string;
  readonly kind: "comment" | "attachment";
}) {
  if (count <= 0) return null;
  const Icon = kind === "comment" ? MessageSquare : Paperclip;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-pill bg-paper-2 px-2 py-0.5 font-mono text-2xs font-medium text-ink-2"
      title={`${String(count)} ${count === 1 ? singular : plural}`}
    >
      <Icon size={11} aria-hidden="true" />
      <span>{count}</span>
    </span>
  );
}

interface TitleCellBadgesProps {
  readonly task: Task;
  readonly umbrellaProgress: UmbrellaProgressSummary | undefined;
  readonly runBadge: RunBadge;
  readonly effectiveNow: Date;
}

export function TitleCellBadges({ task, umbrellaProgress, runBadge, effectiveNow }: TitleCellBadgesProps) {
  const spentMs = getSpentMs(task);
  const actor = getLastActor(task);
  const { stallByTaskId } = useWorkStallsContext();
  const stall = stallByTaskId.get(task.id);

  return (
    <>
      <UmbrellaProgressBadge progress={umbrellaProgress} />
      {stall && <StalledBadge reason={stall.reason} />}
      {runBadge !== undefined && <TaskRunBadge badge={runBadge} now={effectiveNow} />}
      <ChecklistProgressBadge checklist={task.checklist} />
      <CountPill count={task.commentCount ?? 0} singular="comment" plural="comments" kind="comment" />
      <CountPill count={task.attachmentCount ?? 0} singular="attachment" plural="attachments" kind="attachment" />
      {spentMs !== undefined && (
        <span
          className="inline-flex items-center gap-1 rounded-pill bg-paper-2 px-2 py-0.5 font-mono text-2xs font-medium text-ink-2"
          title="Time spent"
        >
          <Clock size={11} aria-hidden="true" />
          <span>{formatDuration(spentMs)}</span>
        </span>
      )}
      {actor !== undefined && (
        <span
          className="inline-flex items-center gap-1 rounded-pill bg-paper-2 px-2 py-0.5 font-mono text-2xs font-medium text-ink-2"
          title={`Last touched by ${actor}`}
        >
          <Bot size={11} aria-hidden="true" />
          <span>{actor}</span>
        </span>
      )}
      <ApprovalBadge pending={task.pendingApproval === true} />
      <NeedsHumanBadge reason={task.needsHuman} />
      <BlockedBadge task={task} />
    </>
  );
}

interface RowActionsCellProps {
  readonly task: Task;
  readonly onApprove?: ((task: Task) => void) | undefined;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
}

export function RowActionsCell({ task, onApprove, onEdit, onDelete }: RowActionsCellProps) {
  return (
    <td className="py-3 pr-4 text-right whitespace-nowrap">
      <div className="flex items-center justify-end gap-1">
        {task.pendingApproval === true && onApprove && (
          <button
            type="button"
            onClick={() => {
              onApprove(task);
            }}
            title="Approve task"
            aria-label={`Approve ${task.title}`}
            className="rounded-md p-1.5 text-ink-3 transition-colors hover:bg-ok-soft hover:text-ok focus-visible:outline-focus"
          >
            <ShieldCheck size={ICON_SIZE} />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onEdit(task);
          }}
          title="Edit task"
          aria-label={`Edit ${task.title}`}
          className="rounded-md p-1.5 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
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
          className="rounded-md p-1.5 text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-focus"
        >
          <Trash2 size={ICON_SIZE} />
        </button>
      </div>
    </td>
  );
}

interface RowStatusAndMetaCellsProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly showProject: boolean;
  readonly onMoveToBacklog: ((task: Task) => void) | undefined;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
}

function RowStatusCell({
  task,
  onMoveToBacklog,
  onStatusChange,
}: Pick<RowStatusAndMetaCellsProps, "task" | "onMoveToBacklog" | "onStatusChange">) {
  return (
    <td className="py-3 px-3 whitespace-nowrap">
      {task.pendingApproval !== true && onMoveToBacklog && (
        <button
          type="button"
          onClick={() => {
            onMoveToBacklog(task);
          }}
          className="mr-2 rounded-md border border-rule px-2 py-0.5 text-2xs font-semibold text-ink focus-visible:outline-focus"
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
        className="rounded-md border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-semibold text-ink focus-visible:outline-focus"
      >
        <option value="todo">To Do</option>
        <option value="in_progress">In Progress</option>
        <option value="done">Done</option>
        <option value="archived">Archived</option>
      </select>
    </td>
  );
}

export function RowStatusAndMetaCells({
  task,
  project,
  showProject,
  onMoveToBacklog,
  onStatusChange,
}: RowStatusAndMetaCellsProps) {
  return (
    <>
      {showProject && <td className="py-3 px-3 whitespace-nowrap text-ink-2">{project?.name ?? "\u2014"}</td>}
      <RowStatusCell task={task} onMoveToBacklog={onMoveToBacklog} onStatusChange={onStatusChange} />
      <td className="py-3 px-3 whitespace-nowrap">
        {task.priority ? (
          <span
            className={`rounded-pill border px-2 py-0.5 text-2xs uppercase tracking-wider ${PRIORITY_BADGES[task.priority]}`}
          >
            {task.priority}
          </span>
        ) : (
          <span className="text-ink-3">{"\u2014"}</span>
        )}
      </td>
      <td className="py-3 px-3 whitespace-nowrap font-mono text-ink-2">{task.dueDate ?? "\u2014"}</td>
    </>
  );
}

export function RowToggleCell({
  task,
  onStatusChange,
  onComplete,
}: {
  readonly task: Task;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onComplete: (task: Task) => void;
}) {
  const isDone = task.status === "done";
  const toggleLabel = isDone ? "Mark as To Do" : "Mark as Done";
  return (
    <td className="py-3 pl-4">
      <button
        type="button"
        onClick={() => {
          if (isDone) onStatusChange(task, "todo");
          else onComplete(task);
        }}
        title={toggleLabel}
        aria-label={toggleLabel}
        className="text-ink-3 hover:text-ok focus-visible:outline-focus"
      >
        {isDone ? (
          <CheckCircle2 size={16} className="text-ok" />
        ) : (
          <Circle size={16} className="text-ink-3 hover:text-ok" />
        )}
      </button>
    </td>
  );
}
