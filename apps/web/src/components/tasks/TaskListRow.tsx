import {
  resolveParentLink,
  type AgentRun,
  type Project,
  type T3ProjectActiveSession,
  type Task,
  type TaskLinkSummary,
  type TaskStatus,
  type UmbrellaProgressSummary,
} from "@bitig/core";
import { useWorkStallsContext } from "../../domain/work-stalls-context";
import { TaskBasketToggle } from "./TaskBasketToggle";
import { TaskCode } from "./TaskCode";
import { T3GitBadges } from "./T3GitBadges";
import { taskRunBadge, threadUpdatedAtFor } from "./task-run-liveness";
import {
  ParentRowChip,
  RowActionsCell,
  RowStatusAndMetaCells,
  RowToggleCell,
  TitleCellBadges,
} from "./TaskListRowCells";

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

interface TaskListTitleCellProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly agentRun: AgentRun | undefined;
  readonly parentLink: TaskLinkSummary | null;
  readonly parentEntity: Task | undefined;
  readonly runBadge: ReturnType<typeof taskRunBadge>;
  readonly umbrellaProgress: UmbrellaProgressSummary | undefined;
  readonly effectiveNow: Date;
  readonly onView: (task: Task) => void;
}

function TaskListTitleTopRow(props: Omit<TaskListTitleCellProps, "agentRun">) {
  const { task, project, parentLink, parentEntity, runBadge, umbrellaProgress, effectiveNow, onView } = props;
  const isDone = task.status === "done";
  return (
    <span className="flex flex-wrap items-center gap-2">
      <TaskBasketToggle task={task} project={project} />
      <TaskCode task={task} project={project} />
      <button
        type="button"
        onClick={() => {
          onView(task);
        }}
        title="View task details"
        className={`cursor-pointer self-start text-left font-semibold text-ink hover:underline focus-visible:outline-focus ${isDone ? "line-through text-ink-3" : ""}`}
      >
        {task.title}
      </button>
      <ParentRowChip parentLink={parentLink} parentEntity={parentEntity} onView={onView} />
      <TitleCellBadges
        task={task}
        umbrellaProgress={umbrellaProgress}
        runBadge={runBadge}
        effectiveNow={effectiveNow}
      />
    </span>
  );
}

function TaskListTitleCell(props: TaskListTitleCellProps) {
  const { task, agentRun } = props;
  const { stallByTaskId, waitingReasonByTaskId } = useWorkStallsContext();
  const stall = stallByTaskId.get(task.id);
  const waitingReason = waitingReasonByTaskId.get(task.id);
  const showWaiting = waitingReason !== undefined && waitingReason !== stall?.reason;

  return (
    <td className="py-3 px-3 min-w-[200px]">
      <div className="flex flex-col gap-1">
        <TaskListTitleTopRow {...props} />
        {stall && <span className="line-clamp-1 text-2xs font-medium text-danger">Stalled: {stall.reason}</span>}
        {showWaiting && <span className="line-clamp-1 text-2xs text-ink-2">{waitingReason}</span>}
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
      <TaskListTitleCell
        task={task}
        project={project}
        agentRun={agentRun}
        parentLink={parentLink}
        parentEntity={parentEntity}
        runBadge={runBadge}
        umbrellaProgress={props.umbrellaProgress}
        effectiveNow={effectiveNow}
        onView={props.onView}
      />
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
