import { TaskRoleSelect } from "../TaskRoleSelect";
import { useRoleOptions } from "../../../domain/task-roles";
import { formatDuration, type Project, type RunNotificationLevel, type Task } from "@bitig/core";
import { Clock, X } from "lucide-react";
import { taskRef } from "../../../domain/task-ref";
import { Link } from "../../../routing/Link";
import { taskPageHref } from "../../../routing/router";
import { RunNotificationLevelToggle } from "../RunNotificationLevelToggle";
import { TaskCode } from "../TaskCode";
import { ICON_SIZE, PRIORITY_BADGES, STATUS_LABELS } from "./helpers";

function StatusAndPriorityChips({ task, project }: { readonly task: Task; readonly project: Project | undefined }) {
  return (
    <>
      <TaskCode task={task} project={project} />
      {project && (
        <span className="rounded-md bg-paper-2 px-2 py-0.5 text-2xs font-semibold text-ink-2">{project.name}</span>
      )}
      <span className="rounded-pill border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-semibold text-ink-2">
        {STATUS_LABELS[task.status]}
      </span>
      {task.priority && (
        <span
          className={`rounded-pill border px-2 py-0.5 text-2xs uppercase tracking-wider ${
            PRIORITY_BADGES[task.priority]
          }`}
        >
          {task.priority}
        </span>
      )}
    </>
  );
}

interface HeaderBadgesProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly projects: Project[];
  readonly spentMs: number | undefined;
  readonly onNotificationLevelChange: ((task: Task, level: RunNotificationLevel | null) => unknown) | undefined;
  readonly onRoleChange: ((task: Task, roleId: string | null) => unknown) | undefined;
}

function HeaderBadges(props: HeaderBadgesProps) {
  const { task, project, projects, spentMs, onNotificationLevelChange, onRoleChange } = props;
  const roles = useRoleOptions();
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5">
      <StatusAndPriorityChips task={task} project={project} />
      {spentMs !== undefined && (
        <span
          title="Active time spent on this task"
          className="inline-flex items-center gap-1 rounded-pill border border-accent/30 bg-accent-soft px-2 py-0.5 font-mono text-2xs font-semibold text-accent-ink"
        >
          <Clock size={11} aria-hidden="true" />
          {formatDuration(spentMs)}
        </span>
      )}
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
      <Link
        href={taskPageHref(taskRef(task, projects))}
        className="ml-auto inline-flex items-center gap-1 rounded-pill border border-rule bg-paper-2 px-2.5 py-0.5 text-2xs font-semibold text-accent-ink transition-colors hover:bg-paper-3 focus-visible:outline-focus"
      >
        Open full page
      </Link>
    </div>
  );
}

interface ModalHeaderProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly projects: Project[];
  readonly isDone: boolean;
  readonly spentMs: number | undefined;
  readonly onClose: () => void;
  readonly onNotificationLevelChange: ((task: Task, level: RunNotificationLevel | null) => unknown) | undefined;
  readonly onRoleChange: ((task: Task, roleId: string | null) => unknown) | undefined;
}

export function ModalHeader({
  task,
  project,
  projects,
  isDone,
  spentMs,
  onClose,
  onNotificationLevelChange,
  onRoleChange,
}: ModalHeaderProps) {
  return (
    <>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close dialog"
        className="absolute top-4 right-4 text-ink-3 transition-colors hover:text-ink"
      >
        <X size={ICON_SIZE} />
      </button>

      <div className="mb-4 pr-6">
        <HeaderBadges
          task={task}
          project={project}
          projects={projects}
          spentMs={spentMs}
          onNotificationLevelChange={onNotificationLevelChange}
          onRoleChange={onRoleChange}
        />
        <h2
          id="task-detail-title"
          className={`m-0 font-display text-lg font-bold text-ink ${isDone ? "line-through text-ink-3" : ""}`}
        >
          {task.title}
        </h2>
      </div>
    </>
  );
}
