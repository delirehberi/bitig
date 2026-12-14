import { useContext } from "react";
import { CheckCircle2, Circle, Tag } from "lucide-react";
import type { AgentRun, Project, Task, TaskLinkSummary, TaskStatus, UmbrellaProgressSummary } from "@bitig/core";
import { ApprovalNote } from "./Approval";
import { NeedsHumanNote } from "./NeedsHuman";
import { RunApprovalActions } from "./RunApprovalActions";
import { QueueWaitingNote, StalledNote } from "./StalledStatus";
import { T3GitBadges } from "./T3GitBadges";
import { taskRunBadge } from "./task-run-liveness";
import { isFeedbackTask } from "../../domain/feedback-tasks";
import { useWorkStallsContext } from "../../domain/work-stalls-context";
import { FeedbackTaskControlsContext, type FeedbackTaskControls } from "./feedback-task-controls";
import { FeedbackReviewButtons } from "./FeedbackReviewButtons";
import { TaskCardFooter, TaskCardHeader } from "./TaskCardParts";

interface TaskCardProps {
  readonly task: Task;
  readonly projects: Project[];
  readonly agentRun?: AgentRun | undefined;
  readonly threadUpdatedAt?: string | undefined;
  readonly now?: Date | undefined;
  readonly umbrellaProgress?: UmbrellaProgressSummary | undefined;
  readonly parentTask?: TaskLinkSummary | null | undefined;
  readonly onViewParent?: (() => void) | undefined;
  readonly onView: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  /** Assigns or unassigns the task's role (#BIT-231); omit to hide the picker. */
  readonly onRoleChange?: ((task: Task, roleId: string | null) => unknown) | undefined;
  readonly onDelete: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onMoveToBacklog?: ((task: Task) => void) | undefined;
  readonly onApprove?: ((task: Task) => void) | undefined;
  readonly onReorder?: ((direction: -1 | 1) => void) | undefined;
  readonly showProject?: boolean;
}

function getCardAppearanceClass(isArchived: boolean, isDone: boolean): string {
  if (isArchived) return "w-4/5 border-rule/60 px-3 py-2 opacity-75 hover:w-full hover:p-4 hover:opacity-100";
  if (isDone) return "border-rule/60 p-4 opacity-80";
  return "border-rule p-4";
}

interface TaskCardTitleRowProps {
  readonly task: Task;
  readonly isCompleted: boolean;
  readonly onView: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
}

function TaskCardTitleRow({ task, isCompleted, onView, onComplete, onStatusChange }: TaskCardTitleRowProps) {
  const toggleLabel = isCompleted ? "Mark as To Do" : "Mark as Done";
  return (
    <div className="mt-2.5 flex items-start gap-2.5">
      <button
        type="button"
        onClick={() => {
          if (isCompleted) onStatusChange(task, "todo");
          else onComplete(task);
        }}
        title={toggleLabel}
        aria-label={toggleLabel}
        className="mt-0.5 text-ink-3 transition-colors hover:text-ok focus-visible:outline-focus"
      >
        {isCompleted ? (
          <CheckCircle2 size={18} className="text-ok" />
        ) : (
          <Circle size={18} className="text-ink-3 hover:text-ok" />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <h4
          className={`m-0 font-display text-sm font-semibold text-ink ${isCompleted ? "line-through text-ink-3" : ""}`}
        >
          <button
            type="button"
            onClick={() => {
              onView(task);
            }}
            title="View task details"
            className="cursor-pointer text-left font-[inherit] text-[inherit] [text-decoration:inherit] hover:underline focus-visible:outline-focus"
          >
            {task.title}
          </button>
        </h4>
        {!isCompleted && task.description && (
          <p className="m-0 mt-1 line-clamp-2 text-xs text-ink-2">{task.description}</p>
        )}
      </div>
    </div>
  );
}

function TaskCardApprovalBlock({
  task,
  reviewControls,
  onApprove,
  onDelete,
}: {
  readonly task: Task;
  readonly reviewControls: FeedbackTaskControls | null;
  readonly onApprove: ((task: Task) => void) | undefined;
  readonly onDelete: (task: Task) => void;
}) {
  if (task.pendingApproval !== true) return null;
  return (
    <div className="mt-3">
      <ApprovalNote
        pending
        compact
        onApprove={
          onApprove
            ? () => {
                onApprove(task);
              }
            : undefined
        }
        onReject={
          reviewControls
            ? undefined
            : () => {
                onDelete(task);
              }
        }
        extraActions={reviewControls ? <FeedbackReviewButtons task={task} controls={reviewControls} /> : undefined}
      />
    </div>
  );
}

function TaskCardActiveExtras({ task, agentRun }: { readonly task: Task; readonly agentRun: AgentRun | undefined }) {
  const labels = task.labels ?? [];
  return (
    <>
      {agentRun?.awaitingApproval && (
        <div className="mt-2">
          <RunApprovalActions taskId={task.id} run={agentRun} />
        </div>
      )}
      {agentRun && (
        <T3GitBadges
          branch={agentRun.branch}
          headSha={agentRun.headSha}
          diffStat={agentRun.diffStat}
          pullRequestUrls={agentRun.pullRequestUrls}
          className="mt-2.5"
        />
      )}
      {labels.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          <Tag size={12} className="text-ink-3" />
          {labels.map((label) => (
            <span key={label} className="rounded-pill bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2">
              #{label}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

function computeCardRunBadge(args: {
  readonly task: Task;
  readonly agentRun: TaskCardProps["agentRun"];
  readonly threadUpdatedAt: TaskCardProps["threadUpdatedAt"];
  readonly isArchived: boolean;
  readonly effectiveNow: Date;
}) {
  if (args.isArchived) return undefined;
  return taskRunBadge({
    run: args.agentRun,
    threadUpdatedAt: args.threadUpdatedAt,
    taskUpdatedAt: args.task.updatedAt,
    taskStatus: args.task.status,
    taskNeedsHuman: args.task.needsHuman,
    taskPendingApproval: args.task.pendingApproval,
    now: args.effectiveNow,
  });
}

function TaskCardLowerSection({
  props,
  reviewControls,
  isArchived,
}: {
  readonly props: TaskCardProps;
  readonly reviewControls: FeedbackTaskControls | null;
  readonly isArchived: boolean;
}) {
  const { task, agentRun } = props;
  const { stallByTaskId, waitingReasonByTaskId } = useWorkStallsContext();
  const stall = stallByTaskId.get(task.id);
  const waitingReason = waitingReasonByTaskId.get(task.id);
  const showWaiting = waitingReason !== undefined && waitingReason !== stall?.reason;

  return (
    <>
      <TaskCardApprovalBlock
        task={task}
        reviewControls={reviewControls}
        onApprove={props.onApprove}
        onDelete={props.onDelete}
      />
      {task.needsHuman !== undefined && (
        <div className="mt-3">
          <NeedsHumanNote reason={task.needsHuman} compact />
        </div>
      )}
      {stall && (
        <div className="mt-3">
          <StalledNote stall={stall} compact />
        </div>
      )}
      {showWaiting && (
        <div className="mt-2">
          <QueueWaitingNote reason={waitingReason} compact />
        </div>
      )}
      {!isArchived && <TaskCardActiveExtras task={task} agentRun={agentRun} />}
    </>
  );
}

function TaskCardBody({
  props,
  project,
  showProject,
  reviewControls,
  runBadge,
  effectiveNow,
  isDone,
  isArchived,
}: {
  readonly props: TaskCardProps;
  readonly project: Project | undefined;
  readonly showProject: boolean;
  readonly reviewControls: FeedbackTaskControls | null;
  readonly runBadge: ReturnType<typeof taskRunBadge>;
  readonly effectiveNow: Date;
  readonly isDone: boolean;
  readonly isArchived: boolean;
}) {
  return (
    <div>
      <TaskCardHeader
        task={props.task}
        project={project}
        showProject={showProject}
        reviewControls={reviewControls}
        parentTask={props.parentTask}
        onViewParent={props.onViewParent}
        umbrellaProgress={props.umbrellaProgress}
        runBadge={runBadge}
        effectiveNow={effectiveNow}
        onReorder={props.onReorder}
        onEdit={props.onEdit}
        onRoleChange={props.onRoleChange}
        onDelete={props.onDelete}
      />
      <TaskCardTitleRow
        task={props.task}
        isCompleted={isDone || isArchived}
        onView={props.onView}
        onComplete={props.onComplete}
        onStatusChange={props.onStatusChange}
      />
      <TaskCardLowerSection props={props} reviewControls={reviewControls} isArchived={isArchived} />
    </div>
  );
}

export function TaskCard(props: TaskCardProps) {
  const { task, projects, agentRun, threadUpdatedAt, now, showProject = true } = props;
  const project = projects.find((p) => p.id === task.projectId);
  const feedbackControls = useContext(FeedbackTaskControlsContext);
  const reviewControls = isFeedbackTask(task) && task.pendingApproval === true ? feedbackControls : null;
  const isDone = task.status === "done";
  const isArchived = task.status === "archived";
  const effectiveNow = now ?? new Date();
  const runBadge = computeCardRunBadge({ task, agentRun, threadUpdatedAt, isArchived, effectiveNow });

  return (
    <article
      className={`group relative flex flex-col justify-between rounded-lg border bg-paper transition-all hover:border-rule-strong hover:shadow-xs ${getCardAppearanceClass(isArchived, isDone)}`}
    >
      <TaskCardBody
        props={props}
        project={project}
        showProject={showProject}
        reviewControls={reviewControls}
        runBadge={runBadge}
        effectiveNow={effectiveNow}
        isDone={isDone}
        isArchived={isArchived}
      />
      <TaskCardFooter
        task={task}
        isArchived={isArchived}
        onMoveToBacklog={props.onMoveToBacklog}
        onStatusChange={props.onStatusChange}
      />
    </article>
  );
}
