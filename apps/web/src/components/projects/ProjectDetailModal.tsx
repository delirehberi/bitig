import { useEffect, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Bell,
  Edit2,
  FolderKanban,
  Hand,
  KeyRound,
  ListTodo,
  MessagesSquare,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  DEFAULT_RUN_NOTIFICATION_LEVEL,
  RUN_NOTIFICATION_LEVELS,
  RUN_NOTIFICATION_LEVEL_LABELS,
  type Project,
  type ProjectKind,
  type RunNotificationLevel,
  type T3ProjectMapping,
  type Task,
} from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { Link } from "../../routing/Link";
import { newConversationHref } from "../conversations/conversation-model";
import { Markdown } from "../Markdown";
import type { ResolvedProjectActiveSession } from "./activeSessions";
import { ProjectActiveSessionsList } from "./ProjectCard";
import { ProjectT3Panel } from "./ProjectT3Panel";
import { ProjectRunSettingsPanel } from "./ProjectRunSettingsPanel";
import { ApprovalGatesSettings } from "../tasks/ApprovalGatesSettings";
import { useRunProfiles } from "../../domain/run-profiles";
import { ResourceLinks } from "./Resources";
import { ProjectFeedbackPanel } from "./ProjectFeedbackPanel";
import { ProjectMemoryPanel } from "./ProjectMemoryPanel";

type ProjectDetailTab = "details" | "memory" | "feedback";

interface ProjectDetailModalProps {
  /** Shows the Feedback tab (cloudflare mode only, the Worker's feedback form routes). */
  readonly feedbackFormsEnabled?: boolean | undefined;
  /** Lets editors and above manage feedback forms; viewers see the tab read-only. */
  readonly canEditFeedbackForms?: boolean | undefined;
  /** Shows the Memory tab (cloudflare mode, backed by D1 project memory #BIT-234). */
  readonly memoryEnabled?: boolean | undefined;
  /** Lets editors and above manage project memory entries; viewers see the tab read-only. */
  readonly canEditMemory?: boolean | undefined;
  readonly project: Project | null;
  readonly tasks: readonly Task[];
  readonly activeSessions?: readonly ResolvedProjectActiveSession[];
  /** Lets an organisation owner register or unregister the project's T3 host folder (#BIT-148). */
  readonly canManageHostFolder?: boolean | undefined;
  /** Notifies the parent when the project's host folder mapping changes (#BIT-152). */
  readonly onMappingChange?: ((projectId: string, mapping: T3ProjectMapping | undefined) => void) | undefined;
  /** Updates the project's default run notification level for tasks (#BIT-290). */
  readonly onNotificationLevelChange?: ((project: Project, level: RunNotificationLevel) => unknown) | undefined;
  readonly onClose: () => void;
  readonly onEdit: (project: Project) => void;
  readonly onDelete: (project: Project) => void;
  readonly onSelectTasks: (projectId: string) => void;
  readonly onArchive?: (project: Project) => void;
  readonly onRecover?: (project: Project) => void;
}

const ICON_SIZE = 16;

const KIND_COLORS: Record<ProjectKind, string> = {
  hobby: "bg-paper-3 text-ink-2",
  paid: "bg-ok-soft text-ok",
  open_source: "bg-accent-soft text-accent-ink",
  personal: "bg-paper-3 text-ink",
  internal: "bg-rule-strong text-ink",
};

function Field({
  label,
  icon: Icon,
  children,
}: {
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly children: React.ReactNode;
}) {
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

export function ProjectDetailModal({
  project,
  tasks,
  activeSessions = [],
  canManageHostFolder = false,
  feedbackFormsEnabled = false,
  canEditFeedbackForms = false,
  memoryEnabled = false,
  canEditMemory = false,
  onMappingChange,
  onNotificationLevelChange,
  onClose,
  onEdit,
  onDelete,
  onSelectTasks,
  onArchive,
  onRecover,
}: ProjectDetailModalProps) {
  const isOpen = project !== null;
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, isOpen);
  const { levels: runLevels } = useRunProfiles();
  // The tab is remembered per project, so opening another project starts on Details.
  const [tabState, setTabState] = useState<{ readonly projectId: string; readonly tab: ProjectDetailTab }>({
    projectId: "",
    tab: "details",
  });
  const tabs: readonly (readonly [ProjectDetailTab, string])[] = [
    ["details", "Details"],
    ...(memoryEnabled ? ([["memory", "Memory"]] as const) : []),
    ...(feedbackFormsEnabled ? ([["feedback", "Feedback"]] as const) : []),
  ];
  const requestedTab: ProjectDetailTab = tabState.projectId === project?.id ? tabState.tab : "details";
  const activeTab: ProjectDetailTab = tabs.some(([tab]) => tab === requestedTab) ? requestedTab : "details";

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!project) return null;

  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  const doneTasks = projectTasks.filter((t) => t.status === "done" || t.status === "archived");
  const openTasks = projectTasks.filter((t) => t.status === "todo" || t.status === "in_progress");
  const needsHumanTasks = projectTasks.filter((t) => t.needsHuman !== undefined);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-detail-title"
      className="fixed inset-0 z-modal flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`relative max-h-[90vh] w-full overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg outline-none ${
          activeTab === "memory" ? "max-w-2xl" : "max-w-lg"
        }`}
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="absolute top-4 right-4 text-ink-3 transition-colors hover:text-ink"
        >
          <X size={ICON_SIZE} />
        </button>

        <div className="mb-4 pr-6">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span
              className={`rounded-pill px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider ${
                KIND_COLORS[project.kind]
              }`}
            >
              {project.kind.replace("_", " ")}
            </span>
            {project.key && (
              <span className="font-mono text-xs font-semibold text-ink-3" title="Key for ticket codes">
                {project.key}
              </span>
            )}
          </div>
          <h2 id="project-detail-title" className="m-0 font-display text-lg font-bold text-ink">
            {project.name}
          </h2>
        </div>

        {tabs.length > 1 && (
          <div role="tablist" aria-label="Project sections" className="mb-4 flex gap-1 border-b border-rule">
            {tabs.map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                onClick={() => {
                  setTabState({ projectId: project.id, tab });
                }}
                className={`-mb-px border-b-2 px-3 py-1.5 text-xs font-semibold ${
                  activeTab === tab ? "border-accent text-accent-ink" : "border-transparent text-ink-3 hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {activeTab === "memory" ? (
          <ProjectMemoryPanel
            key={`memory-${project.id}`}
            projectId={project.id}
            projectKey={project.key}
            tasks={projectTasks}
            canEdit={canEditMemory}
            onNavigateTask={onClose}
          />
        ) : activeTab === "feedback" ? (
          <ProjectFeedbackPanel key={`feedback-${project.id}`} projectId={project.id} canEdit={canEditFeedbackForms} />
        ) : (
        <>
        <div className="mb-5">
          {project.description ? (
            <Markdown content={project.description} />
          ) : (
            <p className="m-0 text-sm text-ink-3">No description</p>
          )}
        </div>

        {project.resources && project.resources.length > 0 && (
          <section aria-labelledby="project-detail-links" className="mb-5">
            <h3
              id="project-detail-links"
              className="m-0 mb-2 text-2xs font-semibold uppercase tracking-wider text-ink-3"
            >
              Links
            </h3>
            <ResourceLinks resources={project.resources} />
          </section>
        )}

        {project.archived !== true && (
          <ProjectT3Panel
            key={project.id}
            project={project}
            canManageHostFolder={canManageHostFolder}
            activeSessionsCount={activeSessions.length}
            onMappingChange={(next) => {
              onMappingChange?.(project.id, next);
            }}
          />
        )}

        {project.archived !== true && (
          <ProjectRunSettingsPanel key={`run-settings-${project.id}`} projectId={project.id} levels={runLevels} />
        )}

        {project.archived !== true && (
          <ApprovalGatesSettings
            scope={{ kind: "project", id: project.id }}
            className="mb-5 rounded-md border border-rule bg-paper-2 p-3.5"
          />
        )}

        {activeSessions.length > 0 && (
          <div className="mb-5">
            <ProjectActiveSessionsList
              projectId={project.id}
              sessions={activeSessions}
              onNavigateTask={onClose}
            />
          </div>
        )}

        <dl className="m-0 mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Tasks" icon={ListTodo}>
            <span>
              <strong className="font-semibold text-ink">{doneTasks.length}</strong> /{" "}
              {projectTasks.length} done ({openTasks.length} open)
            </span>
          </Field>
          <Field label="Key" icon={KeyRound}>
            {project.key ? <span className="font-mono">{project.key}</span> : "—"}
          </Field>
          <Field label="Run notifications" icon={Bell}>
            {onNotificationLevelChange && project.archived !== true ? (
              <select
                aria-label="Project default run notifications"
                value={project.runNotificationLevel ?? DEFAULT_RUN_NOTIFICATION_LEVEL}
                onChange={(e) => {
                  void Promise.resolve(
                    onNotificationLevelChange(project, e.target.value as RunNotificationLevel),
                  ).catch(() => undefined);
                }}
                className="rounded-md border border-rule bg-paper-2 px-2 py-1 text-xs font-medium text-ink focus-visible:outline-focus"
              >
                {RUN_NOTIFICATION_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {RUN_NOTIFICATION_LEVEL_LABELS[level]}
                  </option>
                ))}
              </select>
            ) : (
              <span>
                {RUN_NOTIFICATION_LEVEL_LABELS[
                  project.runNotificationLevel ?? DEFAULT_RUN_NOTIFICATION_LEVEL
                ]}
              </span>
            )}
          </Field>
          {needsHumanTasks.length > 0 && (
            <Field label="Needs you" icon={Hand}>
              <span className="font-semibold text-accent-ink">
                {needsHumanTasks.length} {needsHumanTasks.length === 1 ? "task" : "tasks"}
              </span>
            </Field>
          )}
          <Field label="Created">
            <time
              dateTime={project.createdAt}
              title={formatFullTimestamp(project.createdAt)}
              className="text-xs"
            >
              {formatTimeAgo(project.createdAt)}
            </time>
          </Field>
          <Field label="Updated">
            <time
              dateTime={project.updatedAt}
              title={formatFullTimestamp(project.updatedAt)}
              className="text-xs"
            >
              {formatTimeAgo(project.updatedAt)}
            </time>
          </Field>
        </dl>
        </>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule pt-4">
          <button
            type="button"
            onClick={() => {
              onDelete(project);
            }}
            className="mr-auto inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
          >
            <Trash2 size={14} aria-hidden="true" />
            Delete
          </button>
          {project.archived ? (
            onRecover && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRecover(project);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink"
              >
                <ArchiveRestore size={14} aria-hidden="true" />
                Recover
              </button>
            )
          ) : (
            onArchive && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onArchive(project);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink"
              >
                <Archive size={14} aria-hidden="true" />
                Archive
              </button>
            )
          )}
          {!project.archived && (
            <Link
              href={newConversationHref(project)}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <MessagesSquare size={14} aria-hidden="true" />
              Discuss
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              onClose();
              onSelectTasks(project.id);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink"
          >
            <FolderKanban size={14} aria-hidden="true" />
            View tasks
          </button>
          <button
            type="button"
            onClick={() => {
              onEdit(project);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-opacity hover:opacity-90"
          >
            <Edit2 size={14} aria-hidden="true" />
            Edit
          </button>
        </div>
      </div>
    </div>
  );
}

