import { useContext, useMemo, type ReactNode } from "react";
import { Ban, Check, Clock, Hand, ShieldCheck, ShieldQuestionMark } from "lucide-react";
import {
  isTaskBlocked,
  type AgentRun,
  type T3ProjectActiveSession,
  type Task,
  type TaskLinkSummary,
  type TaskStatus,
} from "@bitig/core";
import { TaskBlockersContext } from "../../domain/task-mentions";
import { Link } from "../../routing/Link";
import { taskHref, useLocationHref } from "../../routing/router";
import { TaskRunBadge } from "./TaskRunBadge";
import { taskRunBadge, threadUpdatedAtFor } from "./task-run-liveness";

type RunBadge = ReturnType<typeof taskRunBadge>;

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  done: "Done",
  archived: "Archived",
};

const STATUS_BADGE_CLASSES: Record<TaskStatus, string> = {
  todo: "border-rule bg-paper text-ink-2",
  in_progress: "border-accent/30 bg-accent-soft text-accent-ink",
  done: "border-ok/30 bg-ok-soft text-ok",
  archived: "border-rule bg-paper text-ink-3",
};

interface TaskChildrenListProps {
  readonly childrenTasks: readonly TaskLinkSummary[];
  readonly tasks?: readonly Task[] | undefined;
  readonly agentRuns?: readonly AgentRun[] | undefined;
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  readonly now?: Date | undefined;
  readonly onApprove?: ((task: Task) => void) | undefined;
  readonly variant?: "modal" | "rail";
}

function isClosedStatus(status: TaskStatus): boolean {
  return status === "done" || status === "archived";
}

function getPendingChildren(
  childrenTasks: readonly TaskLinkSummary[],
  tasksById: ReadonlyMap<string, Task>,
): Task[] {
  const pending: Task[] = [];
  for (const child of childrenTasks) {
    if (isClosedStatus(child.status)) continue;
    const fullTask = tasksById.get(child.id);
    if (fullTask?.pendingApproval === true) pending.push(fullTask);
  }
  return pending;
}

function resolveChildBlockers(
  closed: boolean,
  childTask: Task | undefined,
  blockersOf: ((task: Task) => readonly string[]) | undefined,
  tasksById: ReadonlyMap<string, Task>,
): readonly string[] {
  if (closed || !childTask) return [];
  if (blockersOf) return blockersOf(childTask);
  return isTaskBlocked(childTask, tasksById) ? ["unfinished dependencies"] : [];
}

function computeChildRunBadge(opts: {
  readonly child: TaskLinkSummary;
  readonly childTask: Task | undefined;
  readonly childRun: AgentRun | undefined;
  readonly activeSessions: readonly T3ProjectActiveSession[];
  readonly effectiveNow: Date;
}): RunBadge {
  const { child, childTask, childRun, activeSessions, effectiveNow } = opts;
  if (!childRun) return undefined;
  return taskRunBadge({
    run: childRun,
    threadUpdatedAt: threadUpdatedAtFor(childRun, activeSessions),
    taskUpdatedAt: childTask ? childTask.updatedAt : childRun.updatedAt,
    taskStatus: child.status,
    taskNeedsHuman: childTask?.needsHuman,
    taskPendingApproval: childTask?.pendingApproval,
    now: effectiveNow,
  });
}

function ChildRowChips({
  status,
  runBadge,
  effectiveNow,
  needsHuman,
  blockedBy,
  isPendingApproval,
}: {
  readonly status: TaskStatus;
  readonly runBadge: RunBadge;
  readonly effectiveNow: Date;
  readonly needsHuman: string | undefined;
  readonly blockedBy: readonly string[];
  readonly isPendingApproval: boolean;
}) {
  const needsHumanText = needsHuman ? `Needs you: ${needsHuman}` : "Needs you";
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span data-testid="child-status-chip" className={`inline-flex shrink-0 items-center rounded-pill border px-1.5 py-0.5 text-2xs font-semibold ${STATUS_BADGE_CLASSES[status]}`}>
        {STATUS_LABELS[status]}
      </span>
      {runBadge !== undefined && <TaskRunBadge badge={runBadge} now={effectiveNow} />}
      {needsHuman !== undefined && (
        <span data-testid="child-needs-human-chip" title={needsHumanText} className="inline-flex max-w-full shrink-0 items-center gap-1 rounded-pill border border-accent/30 bg-accent-soft px-1.5 py-0.5 text-2xs font-semibold text-accent-ink">
          <Hand size={10} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{needsHumanText}</span>
        </span>
      )}
      {blockedBy.length > 0 && (
        <span data-testid="child-blocked-chip" title={`Blocked by ${blockedBy.join(", ")}`} className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-danger/30 bg-danger-soft px-1.5 py-0.5 text-2xs font-semibold text-danger">
          <Ban size={10} aria-hidden="true" className="shrink-0" />
          Blocked
        </span>
      )}
      {isPendingApproval && (
        <span data-testid="child-approval-chip" title="In Backlog; approve it before it can be worked on" className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-dashed border-rule-strong bg-paper-3 px-1.5 py-0.5 text-2xs font-semibold text-ink">
          <ShieldQuestionMark size={10} aria-hidden="true" className="shrink-0" />
          Awaiting approval
        </span>
      )}
    </div>
  );
}

function ChildTaskTopLine({
  child,
  closed,
  locationHref,
  pendingChildTask,
  onApprove,
}: {
  readonly child: TaskLinkSummary;
  readonly closed: boolean;
  readonly locationHref: string;
  readonly pendingChildTask: Task | undefined;
  readonly onApprove: ((task: Task) => void) | undefined;
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <Link
        href={taskHref(child.code ?? child.id, locationHref)}
        className={`inline-flex min-w-0 flex-1 items-baseline gap-1.5 text-ink hover:text-accent-ink focus-visible:outline-focus ${closed ? "text-ink-3 line-through" : ""}`}
      >
        {closed ? (
          <Check size={12} aria-hidden="true" className="mt-0.5 shrink-0 self-center text-ok" />
        ) : (
          <Clock size={12} aria-hidden="true" className="mt-0.5 shrink-0 self-center text-ink-3" />
        )}
        {child.code !== undefined && (
          <span className="shrink-0 font-mono text-2xs font-semibold text-ink-3">{child.code}</span>
        )}
        <span className="min-w-0 truncate font-medium">{child.title}</span>
      </Link>
      {pendingChildTask !== undefined && onApprove && (
        <button
          type="button"
          data-testid={`approve-child-${child.id}`}
          aria-label={`Approve ${child.code ?? child.title}`}
          onClick={() => {
            onApprove(pendingChildTask);
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-ok/30 bg-ok-soft px-2 py-0.5 text-2xs font-semibold text-ok transition-colors hover:bg-paper-2 focus-visible:outline-focus"
        >
          <ShieldCheck size={11} aria-hidden="true" />
          Approve
        </button>
      )}
    </div>
  );
}

function ChildTaskRow(props: {
  readonly child: TaskLinkSummary;
  readonly childTask: Task | undefined;
  readonly childRun: AgentRun | undefined;
  readonly activeSessions: readonly T3ProjectActiveSession[];
  readonly effectiveNow: Date;
  readonly locationHref: string;
  readonly blockersOf: ((task: Task) => readonly string[]) | undefined;
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly onApprove?: ((task: Task) => void) | undefined;
}) {
  const { child, childTask } = props;
  const closed = isClosedStatus(child.status);
  const runBadge = computeChildRunBadge(props);
  const blockedBy = resolveChildBlockers(closed, childTask, props.blockersOf, props.tasksById);
  const pendingChildTask = !closed && childTask?.pendingApproval === true ? childTask : undefined;
  const needsHuman = closed ? undefined : childTask?.needsHuman;

  return (
    <li data-testid={`child-task-row-${child.id}`} className="flex flex-col gap-1.5 rounded-md border border-rule bg-paper-2/50 px-2.5 py-2 text-xs">
      <ChildTaskTopLine child={child} closed={closed} locationHref={props.locationHref} pendingChildTask={pendingChildTask} onApprove={props.onApprove} />
      <ChildRowChips
        status={child.status}
        runBadge={runBadge}
        effectiveNow={props.effectiveNow}
        needsHuman={needsHuman}
        blockedBy={blockedBy}
        isPendingApproval={pendingChildTask !== undefined}
      />
    </li>
  );
}

function ChildrenContainer({
  variant,
  headingLabel,
  approveAllButton,
  list,
}: {
  readonly variant: "modal" | "rail";
  readonly headingLabel: string;
  readonly approveAllButton: ReactNode;
  readonly list: ReactNode;
}) {
  if (variant === "rail") {
    return (
      <div>
        <dt className="mb-1.5 flex items-center justify-between gap-2 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          <span>{headingLabel}</span>
          {approveAllButton}
        </dt>
        <dd className="m-0">{list}</dd>
      </div>
    );
  }
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h4 className="m-0 text-xs font-semibold text-ink-2">{headingLabel}</h4>
        {approveAllButton}
      </div>
      {list}
    </div>
  );
}

export function TaskChildrenList({
  childrenTasks,
  tasks,
  agentRuns,
  activeSessions,
  now,
  onApprove,
  variant = "modal",
}: TaskChildrenListProps) {
  const locationHref = useLocationHref();
  const blockersOf = useContext(TaskBlockersContext);
  const tasksById = useMemo(() => new Map((tasks ?? []).map((t) => [t.id, t])), [tasks]);
  const runsByTaskId = useMemo(() => new Map((agentRuns ?? []).map((r) => [r.taskId, r])), [agentRuns]);

  if (childrenTasks.length === 0) return null;

  const effectiveNow = now ?? new Date();
  const sessions = activeSessions ?? [];
  const doneCount = childrenTasks.filter((child) => isClosedStatus(child.status)).length;
  const pendingChildren = getPendingChildren(childrenTasks, tasksById);
  const approveAllButton =
    pendingChildren.length > 0 && onApprove ? (
      <button
        type="button"
        data-testid="approve-all-children"
        onClick={() => {
          for (const pending of pendingChildren) onApprove(pending);
        }}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-ok/30 bg-ok-soft px-2 py-0.5 text-2xs font-semibold normal-case tracking-normal text-ok transition-colors hover:bg-paper-2 focus-visible:outline-focus"
      >
        <ShieldCheck size={11} aria-hidden="true" />
        Approve all
      </button>
    ) : null;

  return (
    <ChildrenContainer
      variant={variant}
      headingLabel={`Children (${String(doneCount)}/${String(childrenTasks.length)})`}
      approveAllButton={approveAllButton}
      list={
        <ul aria-label="Children" data-testid="task-children-list" className="m-0 flex list-none flex-col gap-2 p-0">
          {childrenTasks.map((child) => (
            <ChildTaskRow
              key={child.id}
              child={child}
              childTask={tasksById.get(child.id)}
              childRun={runsByTaskId.get(child.id)}
              activeSessions={sessions}
              effectiveNow={effectiveNow}
              locationHref={locationHref}
              blockersOf={blockersOf}
              tasksById={tasksById}
              onApprove={onApprove}
            />
          ))}
        </ul>
      }
    />
  );
}
