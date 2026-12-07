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
  resolveParentLink,
  type AgentRun,
  type Project,
  type T3ProjectActiveSession,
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
import { TaskBasketToggle } from "./TaskBasketToggle";
import { TaskCode } from "./TaskCode";
import { T3GitBadges } from "./T3GitBadges";
import { UmbrellaProgressBadge } from "./UmbrellaProgressBadge";
import { TaskRunBadge } from "./TaskRunBadge";
import { taskRunBadge, threadUpdatedAtFor } from "./task-run-liveness";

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
  if (task.updatedBy) return task.updatedBy;
  if (task.completedBy) return task.completedBy;
  if (task.startedBy) return task.startedBy;
  if (task.createdBy) return task.createdBy;
  return task.activity?.at(-1)?.actor;
}

function getSpentMs(task: Task): number | undefined {
  if (task.startedAt === undefined && task.completedAt === undefined) return undefined;
  return getTaskTiming(task).spentMs;
}

function ParentRowChip({
  parentLink,
  parentEntity,
  onView,
}: {
  readonly parentLink: TaskLinkSummary | null;
  readonly parentEntity: Task | undefined;
  readonly onView: (task: Task) => void;
}) {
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

function TitleCellBadges({
  task,
  umbrellaProgress,
  runBadge,
  effectiveNow,
}: {
  readonly task: Task;
  readonly umbrellaProgress: UmbrellaProgressSummary | undefined;
  readonly runBadge: RunBadge;
  readonly effectiveNow: Date;
}) {
  const spentMs = getSpentMs(task);
  const actor = getLastActor(task);

  return (
    <>
      <UmbrellaProgressBadge progress={umbrellaProgress} />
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

function RowActionsCell({
  task,
  onApprove,
  onEdit,
  onDelete,
}: {
  readonly task: Task;
  readonly onApprove?: ((task: Task) => void) | undefined;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
}) {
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

function RowStatusAndMetaCells({
  task,
  project,
  showProject,
  onMoveToBacklog,
  onStatusChange,
}: {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly showProject: boolean;
  readonly onMoveToBacklog: ((task: Task) => void) | undefined;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
}) {
  return (
    <>
      {showProject && <td className="py-3 px-3 whitespace-nowrap text-ink-2">{project?.name ?? "\u2014"}</td>}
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

interface TaskListRowProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly allTasksById: ReadonlyMap<string, Task>;
  readonly agentRun: AgentRun | undefined;
  readonly activeSessions: readonly T3ProjectActiveSession[];
  readonly effectiveNow: Date;
  readonly umbrellaProgress: UmbrellaProgressSummary | undefined;
  readonly showProject: boolean;
  readonly onView: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onMoveToBacklog?: ((task: Task) => void) | undefined;
  readonly onApprove?: ((task: Task) => void) | undefined;
}

function RowToggleCell({
  task,
  onStatusChange,
  onComplete,
}: Pick<TaskListRowProps, "onStatusChange" | "onComplete"> & { readonly task: Task }) {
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

export function TaskListRow(props: TaskListRowProps) {
  const { task, project, agentRun, effectiveNow } = props;
  const parentLink = resolveParentLink(task, props.allTasksById, props.projectsById);
  const parentEntity = parentLink ? props.allTasksById.get(parentLink.id) : undefined;
  const runBadge = taskRunBadge({
    run: agentRun,
    threadUpdatedAt: threadUpdatedAtFor(agentRun, props.activeSessions),
    taskUpdatedAt: task.updatedAt,
    taskStatus: task.status,
    taskNeedsHuman: task.needsHuman,
    taskPendingApproval: task.pendingApproval,
    now: effectiveNow,
  });
  const isDone = task.status === "done";

  return (
    <tr className={`transition-colors hover:bg-paper-2/50 ${isDone ? "opacity-75" : ""}`}>
      <RowToggleCell task={task} onStatusChange={props.onStatusChange} onComplete={props.onComplete} />
      <td className="py-3 px-3 min-w-[200px]">
        <div className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <TaskBasketToggle task={task} project={project} />
            <TaskCode task={task} project={project} />
            <button
              type="button"
              onClick={() => {
                props.onView(task);
              }}
              title="View task details"
              className={`cursor-pointer self-start text-left font-semibold text-ink hover:underline focus-visible:outline-focus ${isDone ? "line-through text-ink-3" : ""}`}
            >
              {task.title}
            </button>
            <ParentRowChip parentLink={parentLink} parentEntity={parentEntity} onView={props.onView} />
            <TitleCellBadges
              task={task}
              umbrellaProgress={props.umbrellaProgress}
              runBadge={runBadge}
              effectiveNow={effectiveNow}
            />
          </span>
          {agentRun && (
            <T3GitBadges
              branch={agentRun.branch}
              headSha={agentRun.headSha}
              diffStat={agentRun.diffStat}
              pullRequestUrls={agentRun.pullRequestUrls}
            />
          )}
          {task.description && <span className="line-clamp-1 text-2xs text-ink-3">{task.description}</span>}
        </div>
      </td>
      <RowStatusAndMetaCells
        task={task}
        project={project}
        showProject={props.showProject}
        onMoveToBacklog={props.onMoveToBacklog}
        onStatusChange={props.onStatusChange}
      />
      <RowActionsCell task={task} onApprove={props.onApprove} onEdit={props.onEdit} onDelete={props.onDelete} />
    </tr>
  );
}
