import {
  Archive,
  ArchiveRestore,
  Edit2,
  FolderKanban,
  ListTodo,
  MessagesSquare,
  Server,
  Trash2,
} from "lucide-react";
import type { Project, ProjectKind, Task } from "@bitig/core";
import { Link } from "../../routing/Link";
import { newConversationHref } from "../conversations/conversation-model";
import type { ResolvedProjectActiveSession } from "./activeSessions";
import { ProjectActiveSessionsList } from "./ProjectActiveSessionsList";
import { ResourceLinks } from "./Resources";

export { ProjectActiveSessionsList } from "./ProjectActiveSessionsList";

export interface ProjectBoundHostDisplay {
  readonly hostLabel?: string | undefined;
  readonly folder: string;
}

interface ProjectCardProps {
  readonly project: Project;
  readonly tasks: Task[];
  readonly activeSessions?: readonly ResolvedProjectActiveSession[];
  readonly boundHost?: ProjectBoundHostDisplay | undefined;
  readonly onEdit: (project: Project) => void;
  readonly onDelete: (project: Project) => void;
  readonly onSelect: (projectId: string) => void;
  readonly onView?: (project: Project) => void;
  readonly onArchive?: (project: Project) => void;
  readonly onRecover?: (project: Project) => void;
}

const KIND_COLORS: Record<ProjectKind, string> = {
  hobby: "bg-paper-3 text-ink-2",
  paid: "bg-ok-soft text-ok",
  open_source: "bg-accent-soft text-accent-ink",
  personal: "bg-paper-3 text-ink",
  internal: "bg-rule-strong text-ink",
};

const ICON_SIZE = 14;

interface TaskCounts {
  readonly doneCount: number;
  readonly totalCount: number;
}

interface ArchivedCardHeaderProps {
  readonly project: Project;
  readonly onView: ((project: Project) => void) | undefined;
  readonly onRecover: ((project: Project) => void) | undefined;
  readonly onDelete: (project: Project) => void;
}

function ArchivedCardActions({
  project,
  onRecover,
  onDelete,
}: Pick<ArchivedCardHeaderProps, "project" | "onRecover" | "onDelete">) {
  return (
    <div className="flex shrink-0 items-center gap-1 opacity-80 transition-opacity group-hover:opacity-100">
      {onRecover && (
        <button
          type="button"
          onClick={() => {
            onRecover(project);
          }}
          title="Recover project"
          aria-label={`Recover ${project.name}`}
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 py-1 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus"
        >
          <ArchiveRestore size={ICON_SIZE} />
          <span>Recover</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          onDelete(project);
        }}
        title="Delete project"
        aria-label={`Delete ${project.name}`}
        className="rounded-md p-1 text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-focus"
      >
        <Trash2 size={ICON_SIZE} />
      </button>
    </div>
  );
}

function ArchivedCardHeader({ project, onView, onRecover, onDelete }: ArchivedCardHeaderProps) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`shrink-0 rounded-pill px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider ${KIND_COLORS[project.kind]}`}
        >
          {project.kind.replace("_", " ")}
        </span>
        {project.key && (
          <span className="shrink-0 font-mono text-2xs font-semibold text-ink-3" title="Key for ticket codes">
            {project.key}
          </span>
        )}
        <h3 className="m-0 truncate font-display text-sm font-bold text-ink">
          <button
            type="button"
            onClick={() => {
              onView?.(project);
            }}
            title="View project details"
            className="cursor-pointer truncate text-left font-[inherit] text-[inherit] hover:underline focus-visible:outline-focus"
          >
            {project.name}
          </button>
        </h3>
      </div>
      <ArchivedCardActions project={project} onRecover={onRecover} onDelete={onDelete} />
    </div>
  );
}

interface ArchivedProjectCardProps extends ProjectCardProps {
  readonly counts: TaskCounts;
}

function ArchivedProjectCard(props: ArchivedProjectCardProps) {
  const { project, counts, onView, onRecover, onDelete, onSelect } = props;
  return (
    <article className="group flex w-4/5 flex-col justify-between rounded-lg border border-rule/60 bg-paper px-3.5 py-2.5 opacity-80 transition-all hover:w-full hover:border-rule-strong hover:p-4 hover:opacity-100 hover:shadow-xs">
      <ArchivedCardHeader project={project} onView={onView} onRecover={onRecover} onDelete={onDelete} />
      <div className="mt-2 hidden items-center justify-between border-t border-rule pt-2 text-2xs text-ink-3 group-hover:flex">
        <div className="flex items-center gap-1">
          <ListTodo size={12} />
          <span>
            <strong className="font-semibold text-ink">{counts.doneCount}</strong> / {counts.totalCount} tasks
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            onSelect(project.id);
          }}
          className="flex items-center gap-1 text-2xs font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
        >
          <FolderKanban size={12} />
          View tasks
        </button>
      </div>
    </article>
  );
}

interface ActiveCardHeaderProps {
  readonly project: Project;
  readonly onEdit: (project: Project) => void;
  readonly onArchive: ((project: Project) => void) | undefined;
  readonly onDelete: (project: Project) => void;
}

function ActiveCardActions({ project, onEdit, onArchive, onDelete }: ActiveCardHeaderProps) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => {
          onEdit(project);
        }}
        title="Edit project"
        aria-label={`Edit ${project.name}`}
        className="rounded-md p-1.5 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
      >
        <Edit2 size={ICON_SIZE} />
      </button>
      {onArchive && (
        <button
          type="button"
          onClick={() => {
            onArchive(project);
          }}
          title="Archive project"
          aria-label={`Archive ${project.name}`}
          className="rounded-md p-1.5 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          <Archive size={ICON_SIZE} />
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          onDelete(project);
        }}
        title="Delete project"
        aria-label={`Delete ${project.name}`}
        className="rounded-md p-1.5 text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-focus"
      >
        <Trash2 size={ICON_SIZE} />
      </button>
    </div>
  );
}

function ActiveCardHeader(props: ActiveCardHeaderProps) {
  const { project } = props;
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="flex items-center gap-2">
        <span
          className={`rounded-pill px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider ${KIND_COLORS[project.kind]}`}
        >
          {project.kind.replace("_", " ")}
        </span>
        {project.key && (
          <span className="font-mono text-xs font-semibold text-ink-3" title="Key for ticket codes">
            {project.key}
          </span>
        )}
      </div>
      <ActiveCardActions {...props} />
    </div>
  );
}

function ActiveCardFooter({
  project,
  counts,
  onSelect,
}: {
  readonly project: Project;
  readonly counts: TaskCounts;
  readonly onSelect: (projectId: string) => void;
}) {
  return (
    <div className="mt-5 flex items-center justify-between border-t border-rule pt-3">
      <div className="flex items-center gap-1.5 text-xs text-ink-3">
        <ListTodo size={ICON_SIZE} />
        <span>
          <strong className="text-ink font-semibold">{counts.doneCount}</strong> / {counts.totalCount} tasks
        </span>
      </div>
      <div className="flex items-center gap-3">
        <Link
          href={newConversationHref(project)}
          className="flex items-center gap-1 text-xs font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
        >
          <MessagesSquare size={ICON_SIZE} aria-hidden="true" />
          Discuss
        </Link>
        <button
          type="button"
          onClick={() => {
            onSelect(project.id);
          }}
          className="flex items-center gap-1 text-xs font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
        >
          <FolderKanban size={ICON_SIZE} />
          View tasks
        </button>
      </div>
    </div>
  );
}

export function ProjectCard(props: ProjectCardProps) {
  const { project, tasks, activeSessions = [], boundHost, onEdit, onDelete, onSelect, onView, onArchive } = props;
  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  const doneCount = projectTasks.filter((t) => t.status === "done" || t.status === "archived").length;
  const counts: TaskCounts = { doneCount, totalCount: projectTasks.length };

  if (project.archived === true) {
    return <ArchivedProjectCard {...props} counts={counts} />;
  }

  return (
    <article className="flex flex-col justify-between rounded-lg border border-rule bg-paper p-5 transition-all hover:border-rule-strong hover:shadow-xs">
      <div>
        <ActiveCardHeader project={project} onEdit={onEdit} onArchive={onArchive} onDelete={onDelete} />
        <h3 className="m-0 mt-3 font-display text-base font-bold text-ink">
          <button
            type="button"
            onClick={() => {
              onView?.(project);
            }}
            title="View project details"
            className="cursor-pointer text-left font-[inherit] text-[inherit] hover:underline focus-visible:outline-focus"
          >
            {project.name}
          </button>
        </h3>
        {project.description ? (
          <p className="m-0 mt-1 line-clamp-2 text-xs text-ink-2">{project.description}</p>
        ) : (
          <p className="m-0 mt-1 text-xs italic text-ink-3">No description</p>
        )}
        {boundHost && (
          <div
            data-testid={`project-card-host-${project.id}`}
            className="mt-2.5 inline-flex max-w-full items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-2 py-1 text-2xs text-ink-2"
          >
            <Server size={11} aria-hidden="true" className="shrink-0 text-accent-ink" />
            {boundHost.hostLabel && <span className="shrink-0 font-semibold text-ink">{boundHost.hostLabel}</span>}
            <code className="truncate font-mono text-ink-2">{boundHost.folder}</code>
          </div>
        )}
        <ResourceLinks resources={project.resources} />
        <ProjectActiveSessionsList projectId={project.id} sessions={activeSessions} />
      </div>
      <ActiveCardFooter project={project} counts={counts} onSelect={onSelect} />
    </article>
  );
}

