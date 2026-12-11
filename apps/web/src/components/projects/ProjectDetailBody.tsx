import { Bell, Hand, KeyRound, ListTodo, type LucideIcon } from "lucide-react";
import {
  DEFAULT_RUN_NOTIFICATION_LEVEL,
  RUN_NOTIFICATION_LEVELS,
  RUN_NOTIFICATION_LEVEL_LABELS,
  type Project,
  type RunLevel,
  type RunNotificationLevel,
  type T3ProjectMapping,
  type Task,
} from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Markdown } from "../Markdown";
import { ApprovalGatesSettings } from "../tasks/ApprovalGatesSettings";
import type { ResolvedProjectActiveSession } from "./activeSessions";
import { ProjectActiveSessionsList } from "./ProjectCard";
import { ProjectRunSettingsPanel } from "./ProjectRunSettingsPanel";
import { ProjectT3Panel } from "./ProjectT3Panel";
import { ResourceLinks } from "./Resources";

interface FieldProps {
  readonly label: string;
  readonly icon?: LucideIcon | undefined;
  readonly children: React.ReactNode;
}

function Field({ label, icon: Icon, children }: FieldProps) {
  return (
    <div>
      <dt className="flex items-center gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
        {Icon && <Icon size={12} aria-hidden="true" />}
        {label}
      </dt>
      <dd className="m-0 mt-1 text-sm text-ink">{children}</dd>
    </div>
  );
}

interface RunNotificationsFieldProps {
  readonly project: Project;
  readonly onNotificationLevelChange: ((project: Project, level: RunNotificationLevel) => unknown) | undefined;
}

function RunNotificationsField({ project, onNotificationLevelChange }: RunNotificationsFieldProps) {
  const currentLevel = project.runNotificationLevel ?? DEFAULT_RUN_NOTIFICATION_LEVEL;
  if (!onNotificationLevelChange || project.archived === true) {
    return (
      <Field label="Run notifications" icon={Bell}>
        <span>{RUN_NOTIFICATION_LEVEL_LABELS[currentLevel]}</span>
      </Field>
    );
  }
  return (
    <Field label="Run notifications" icon={Bell}>
      <select
        aria-label="Project default run notifications"
        value={currentLevel}
        onChange={(e) => {
          void Promise.resolve(onNotificationLevelChange(project, e.target.value as RunNotificationLevel)).catch(
            () => undefined,
          );
        }}
        className="rounded-md border border-rule bg-paper-2 px-2 py-1 text-xs font-medium text-ink focus-visible:outline-focus"
      >
        {RUN_NOTIFICATION_LEVELS.map((level) => (
          <option key={level} value={level}>
            {RUN_NOTIFICATION_LEVEL_LABELS[level]}
          </option>
        ))}
      </select>
    </Field>
  );
}

interface ProjectMetadataListProps {
  readonly project: Project;
  readonly tasks: readonly Task[];
  readonly onNotificationLevelChange: ((project: Project, level: RunNotificationLevel) => unknown) | undefined;
}

function ProjectMetadataList({ project, tasks, onNotificationLevelChange }: ProjectMetadataListProps) {
  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  const doneCount = projectTasks.filter((t) => t.status === "done" || t.status === "archived").length;
  const openCount = projectTasks.filter((t) => t.status === "todo" || t.status === "in_progress").length;
  const needsHumanCount = projectTasks.filter((t) => t.needsHuman !== undefined).length;

  return (
    <dl className="m-0 mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Tasks" icon={ListTodo}>
        <span>
          <strong className="font-semibold text-ink">{doneCount}</strong> / {projectTasks.length} done ({openCount}{" "}
          open)
        </span>
      </Field>
      <Field label="Key" icon={KeyRound}>
        {project.key ? <span className="font-mono">{project.key}</span> : "—"}
      </Field>
      <RunNotificationsField project={project} onNotificationLevelChange={onNotificationLevelChange} />
      {needsHumanCount > 0 && (
        <Field label="Needs you" icon={Hand}>
          <span className="font-semibold text-accent-ink">
            {needsHumanCount} {needsHumanCount === 1 ? "task" : "tasks"}
          </span>
        </Field>
      )}
      <Field label="Created">
        <time dateTime={project.createdAt} title={formatFullTimestamp(project.createdAt)} className="text-xs">
          {formatTimeAgo(project.createdAt)}
        </time>
      </Field>
      <Field label="Updated">
        <time dateTime={project.updatedAt} title={formatFullTimestamp(project.updatedAt)} className="text-xs">
          {formatTimeAgo(project.updatedAt)}
        </time>
      </Field>
    </dl>
  );
}

interface ProjectActivePanelsProps {
  readonly project: Project;
  readonly runLevels: readonly RunLevel[];
  readonly canManageHostFolder: boolean;
  readonly activeSessionsCount: number;
  readonly onMappingChange: ((projectId: string, mapping: T3ProjectMapping | undefined) => void) | undefined;
}

function ProjectActivePanels(props: ProjectActivePanelsProps) {
  const { project, runLevels, canManageHostFolder, activeSessionsCount, onMappingChange } = props;
  if (project.archived === true) return null;

  return (
    <>
      <ProjectT3Panel
        key={project.id}
        project={project}
        canManageHostFolder={canManageHostFolder}
        activeSessionsCount={activeSessionsCount}
        onMappingChange={(next) => {
          onMappingChange?.(project.id, next);
        }}
      />
      <ProjectRunSettingsPanel key={`run-settings-${project.id}`} projectId={project.id} levels={runLevels} />
      <ApprovalGatesSettings
        scope={{ kind: "project", id: project.id }}
        className="mb-5 rounded-md border border-rule bg-paper-2 p-3.5"
      />
    </>
  );
}

interface ProjectDetailBodyProps {
  readonly project: Project;
  readonly tasks: readonly Task[];
  readonly activeSessions: readonly ResolvedProjectActiveSession[];
  readonly runLevels: readonly RunLevel[];
  readonly canManageHostFolder: boolean;
  readonly onMappingChange: ((projectId: string, mapping: T3ProjectMapping | undefined) => void) | undefined;
  readonly onNotificationLevelChange: ((project: Project, level: RunNotificationLevel) => unknown) | undefined;
  /** Optional hook when the user follows a task link from an active session. */
  readonly onNavigateTask?: (() => void) | undefined;
}

export function ProjectDetailBody(props: ProjectDetailBodyProps) {
  const { project, tasks, activeSessions, runLevels, canManageHostFolder } = props;
  const hasResources = Boolean(project.resources && project.resources.length > 0);

  return (
    <>
      <div className="mb-5">
        {project.description ? (
          <Markdown content={project.description} />
        ) : (
          <p className="m-0 text-sm text-ink-3">No description</p>
        )}
      </div>
      {hasResources && (
        <section aria-labelledby="project-detail-links" className="mb-5">
          <h3 id="project-detail-links" className="m-0 mb-2 text-2xs font-semibold uppercase tracking-wider text-ink-3">
            Links
          </h3>
          <ResourceLinks resources={project.resources} />
        </section>
      )}
      <ProjectActivePanels
        project={project}
        runLevels={runLevels}
        canManageHostFolder={canManageHostFolder}
        activeSessionsCount={activeSessions.length}
        onMappingChange={props.onMappingChange}
      />
      {activeSessions.length > 0 && (
        <div className="mb-5">
          <ProjectActiveSessionsList
            projectId={project.id}
            sessions={activeSessions}
            onNavigateTask={props.onNavigateTask}
          />
        </div>
      )}
      <ProjectMetadataList
        project={project}
        tasks={tasks}
        onNotificationLevelChange={props.onNotificationLevelChange}
      />
    </>
  );
}
