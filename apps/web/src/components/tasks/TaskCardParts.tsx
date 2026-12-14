import { CornerDownRight, Edit2, GripVertical, Trash2 } from "lucide-react";
import type { Project, Task, TaskLinkSummary, TaskPriority, UmbrellaProgressSummary } from "@bitig/core";
import { TaskBasketToggle } from "./TaskBasketToggle";
import { TaskCode } from "./TaskCode";
import { RunLevelChip } from "./RunLevelChip";
import { UmbrellaProgressBadge } from "./UmbrellaProgressBadge";
import { TaskRunBadge } from "./TaskRunBadge";
import type { taskRunBadge } from "./task-run-liveness";
import { useRunProfiles } from "../../domain/run-profiles";
import { useRoleOptions } from "../../domain/task-roles";
import { useWorkStallsContext } from "../../domain/work-stalls-context";
import { StalledBadge } from "./StalledStatus";
import { TaskRoleSelect } from "./TaskRoleSelect";
import type { FeedbackTaskControls } from "./feedback-task-controls";

export { TaskCardFooter } from "./TaskCardFooter";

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
  readonly onRoleChange?: ((task: Task, roleId: string | null) => unknown) | undefined;
}

function CardRoleSelect({ task, onRoleChange }: Pick<TaskCardHeaderProps, "task" | "onRoleChange">) {
  const roles = useRoleOptions();
  if (!onRoleChange) return null;
  return (
    <TaskRoleSelect
      roleId={task.roleId}
      roles={roles}
      disabled={task.status === "archived"}
      onChange={(roleId) => onRoleChange(task, roleId)}
    />
  );
}

function TaskCardHeaderChips(props: Omit<TaskCardHeaderProps, "onReorder" | "onEdit" | "onDelete">) {
  const { task, project, showProject, reviewControls } = props;
  const runProfiles = useRunProfiles();
  const { stallByTaskId } = useWorkStallsContext();
  const stall = stallByTaskId.get(task.id);

  return (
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
      <ParentTaskChip parentTask={props.parentTask} onViewParent={props.onViewParent} />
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
      <CardRoleSelect task={task} onRoleChange={props.onRoleChange} />
      <UmbrellaProgressBadge progress={props.umbrellaProgress} />
      {stall && <StalledBadge reason={stall.reason} />}
      {props.runBadge !== undefined && <TaskRunBadge badge={props.runBadge} now={props.effectiveNow} />}
    </div>
  );
}

export function TaskCardHeader(props: TaskCardHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-2">
      <TaskCardHeaderChips {...props} />
      <TaskCardActions task={props.task} onReorder={props.onReorder} onEdit={props.onEdit} onDelete={props.onDelete} />
    </div>
  );
}
