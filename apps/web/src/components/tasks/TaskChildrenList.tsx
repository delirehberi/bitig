import { useContext, useMemo } from "react";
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

export interface TaskChildrenListProps {
  readonly childrenTasks: readonly TaskLinkSummary[];
  /** Full workspace tasks used to show child attention flags, blockers, and approve actions. */
  readonly tasks?: readonly Task[] | undefined;
  /** Cached T3 agent runs for showing per-child run-state chips. */
  readonly agentRuns?: readonly AgentRun[] | undefined;
  /** Live T3 sessions for run activity age on child run-state chips. */
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  readonly now?: Date | undefined;
  /** Approves a pending child task; omit to hide Approve / Approve all buttons. */
  readonly onApprove?: ((task: Task) => void) | undefined;
  /** Layout variant: `"modal"` renders an h4 block; `"rail"` renders a `<dt>`/`<dd>` block. */
  readonly variant?: "modal" | "rail";
}

/**
 * Umbrella children list shared by the task detail page side rail and detail modal (#BIT-256).
 * Shows done/total count, per-child status/run-state/needs-human/blocked/approval chips,
 * per-child Approve button for pending children, and an "Approve all" action.
 */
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
  const runsByTaskId = useMemo(
    () => new Map((agentRuns ?? []).map((r) => [r.taskId, r])),
    [agentRuns],
  );

  if (childrenTasks.length === 0) return null;

  const effectiveNow = now ?? new Date();
  const doneCount = childrenTasks.filter(
    (child) => child.status === "done" || child.status === "archived",
  ).length;
  const pendingChildren: Task[] = [];
  for (const child of childrenTasks) {
    if (child.status === "done" || child.status === "archived") continue;
    const fullTask = tasksById.get(child.id);
    if (fullTask?.pendingApproval === true) {
      pendingChildren.push(fullTask);
    }
  }

  const approveAllButton =
    pendingChildren.length > 0 && onApprove ? (
      <button
        type="button"
        data-testid="approve-all-children"
        onClick={() => {
          for (const pending of pendingChildren) {
            onApprove(pending);
          }
        }}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-ok/30 bg-ok-soft px-2 py-0.5 text-2xs font-semibold normal-case tracking-normal text-ok transition-colors hover:bg-paper-2 focus-visible:outline-focus"
      >
        <ShieldCheck size={11} aria-hidden="true" />
        Approve all
      </button>
    ) : null;

  const list = (
    <ul
      aria-label="Children"
      data-testid="task-children-list"
      className="m-0 flex list-none flex-col gap-2 p-0"
    >
      {childrenTasks.map((child) => {
        const closed = child.status === "done" || child.status === "archived";
        const childTask = tasksById.get(child.id);
        const childRun = runsByTaskId.get(child.id);
        const runBadge =
          childRun !== undefined
            ? taskRunBadge({
                run: childRun,
                threadUpdatedAt: threadUpdatedAtFor(childRun, activeSessions ?? []),
                taskUpdatedAt: childTask?.updatedAt ?? childRun.updatedAt,
                taskStatus: child.status,
                taskNeedsHuman: childTask?.needsHuman,
                taskPendingApproval: childTask?.pendingApproval,
                now: effectiveNow,
              })
            : undefined;
        const blockedBy =
          !closed && childTask
            ? blockersOf
              ? blockersOf(childTask)
              : isTaskBlocked(childTask, tasksById)
                ? ["unfinished dependencies"]
                : []
            : [];
        const isBlocked = blockedBy.length > 0;
        const pendingChildTask = !closed && childTask?.pendingApproval === true ? childTask : undefined;
        const isPendingApproval = pendingChildTask !== undefined;
        const needsHuman = !closed ? childTask?.needsHuman : undefined;

        return (
          <li
            key={child.id}
            data-testid={`child-task-row-${child.id}`}
            className="flex flex-col gap-1.5 rounded-md border border-rule bg-paper-2/50 px-2.5 py-2 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <Link
                href={taskHref(child.code ?? child.id, locationHref)}
                className={`inline-flex min-w-0 flex-1 items-baseline gap-1.5 text-ink hover:text-accent-ink focus-visible:outline-focus ${
                  closed ? "text-ink-3 line-through" : ""
                }`}
              >
                {closed ? (
                  <Check size={12} aria-hidden="true" className="mt-0.5 shrink-0 self-center text-ok" />
                ) : (
                  <Clock size={12} aria-hidden="true" className="mt-0.5 shrink-0 self-center text-ink-3" />
                )}
                {child.code !== undefined && (
                  <span className="shrink-0 font-mono text-2xs font-semibold text-ink-3">
                    {child.code}
                  </span>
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

            <div className="flex flex-wrap items-center gap-1">
              <span
                data-testid="child-status-chip"
                className={`inline-flex shrink-0 items-center rounded-pill border px-1.5 py-0.5 text-2xs font-semibold ${STATUS_BADGE_CLASSES[child.status]}`}
              >
                {STATUS_LABELS[child.status]}
              </span>
              {runBadge !== undefined && <TaskRunBadge badge={runBadge} now={effectiveNow} />}
              {needsHuman !== undefined && (
                <span
                  data-testid="child-needs-human-chip"
                  title={needsHuman ? `Needs you: ${needsHuman}` : "Needs you"}
                  className="inline-flex max-w-full shrink-0 items-center gap-1 rounded-pill border border-accent/30 bg-accent-soft px-1.5 py-0.5 text-2xs font-semibold text-accent-ink"
                >
                  <Hand size={10} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">
                    {needsHuman ? `Needs you: ${needsHuman}` : "Needs you"}
                  </span>
                </span>
              )}
              {isBlocked && (
                <span
                  data-testid="child-blocked-chip"
                  title={`Blocked by ${blockedBy.join(", ")}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-danger/30 bg-danger-soft px-1.5 py-0.5 text-2xs font-semibold text-danger"
                >
                  <Ban size={10} aria-hidden="true" className="shrink-0" />
                  Blocked
                </span>
              )}
              {isPendingApproval && (
                <span
                  data-testid="child-approval-chip"
                  title="In Backlog; approve it before it can be worked on"
                  className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-dashed border-rule-strong bg-paper-3 px-1.5 py-0.5 text-2xs font-semibold text-ink"
                >
                  <ShieldQuestionMark size={10} aria-hidden="true" className="shrink-0" />
                  Awaiting approval
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );

  const headingLabel = `Children (${String(doneCount)}/${String(childrenTasks.length)})`;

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
