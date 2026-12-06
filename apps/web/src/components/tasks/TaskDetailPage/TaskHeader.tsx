import { TaskRoleSelect } from "../TaskRoleSelect";
import { useRoleOptions } from "../../../domain/task-roles";
import { Clock, ShieldQuestionMark } from "lucide-react";
import { formatDuration, getTaskTiming, type Project, type Task } from "@bitig/core";
import { RunNotificationLevelToggle } from "../RunNotificationLevelToggle";
import { TaskRunBadge } from "../TaskRunBadge";
import { STATUS_LABELS } from "../timeline/labels";
import type { TaskDetailPageProps } from "./types";
import type { TaskRunContext } from "./useTaskRunContext";
import { isClosedStatus, PRIORITY_BADGES, PRIORITY_LABELS } from "./utils";
import { WaitingChip } from "./WaitingChip";

function TaskStateChips({ task }: { readonly task: Task }) {
  return (
    <>
      <span className="rounded-pill border border-rule bg-paper-2 px-2.5 py-0.5 text-2xs font-semibold text-ink-2">
        {STATUS_LABELS[task.status]}
      </span>
      {task.priority && (
        <span
          className={`rounded-pill border px-2.5 py-0.5 text-2xs uppercase tracking-wider ${
            PRIORITY_BADGES[task.priority]
          }`}
        >
          {PRIORITY_LABELS[task.priority]}
        </span>
      )}
      {task.pendingApproval === true && (
        <span className="inline-flex items-center gap-1 rounded-pill border border-dashed border-rule-strong bg-paper-3 px-2.5 py-0.5 text-2xs font-semibold text-ink">
          <ShieldQuestionMark size={11} aria-hidden="true" />
          Awaiting approval
        </span>
      )}
    </>
  );
}

function RunChips({ task, run }: { readonly task: Task; readonly run: TaskRunContext }) {
  const { activeRun, t3, badge, isWaitingForHuman, now } = run;
  return (
    <>
      {isWaitingForHuman && (
        <WaitingChip
          t3={t3}
          needsHuman={task.needsHuman}
          lastActivityAt={activeRun?.state === "waiting_for_approval" ? badge?.lastActivityAt : undefined}
          now={now}
        />
      )}
      {badge !== undefined && !(isWaitingForHuman && badge.kind === "waiting_for_you") && (
        <TaskRunBadge badge={badge} now={now} />
      )}
    </>
  );
}

function TimeSpentChip({ task }: { readonly task: Task }) {
  if (task.startedAt === undefined && task.completedAt === undefined) return null;
  const { spentMs } = getTaskTiming(task);
  if (spentMs === undefined) return null;
  return (
    <span
      title="Active time spent on this task"
      className="inline-flex items-center gap-1 rounded-pill border border-accent/30 bg-accent-soft px-2.5 py-0.5 font-mono text-2xs font-semibold text-accent-ink"
    >
      <Clock size={11} aria-hidden="true" />
      {formatDuration(spentMs)}
    </span>
  );
}

export function TaskHeader({
  task,
  project,
  run,
  onNotificationLevelChange,
  onRoleChange,
}: {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly run: TaskRunContext;
  readonly onNotificationLevelChange: TaskDetailPageProps["onNotificationLevelChange"];
  readonly onRoleChange: TaskDetailPageProps["onRoleChange"];
}) {
  const roles = useRoleOptions();
  return (
    <header className="border-b border-rule py-3.5">
      <h1
        className={`m-0 mb-2 font-display text-xl font-bold tracking-tight text-ink ${
          isClosedStatus(task.status) ? "line-through text-ink-3" : ""
        }`}
      >
        {task.title}
      </h1>
      <div className="flex flex-wrap items-center gap-1.5">
        <TaskStateChips task={task} />
        <RunChips task={task} run={run} />
        <TimeSpentChip task={task} />
        {onNotificationLevelChange && (
          <RunNotificationLevelToggle
            placement="task-header"
            value={task.runNotificationLevel}
            projectDefault={project?.runNotificationLevel}
            onChange={(level) => onNotificationLevelChange(task, level)}
          />
        )}
        {onRoleChange && (
          <TaskRoleSelect
            roleId={task.roleId}
            roles={roles}
            disabled={task.status === "archived"}
            onChange={(roleId) => onRoleChange(task, roleId)}
          />
        )}
      </div>
    </header>
  );
}
