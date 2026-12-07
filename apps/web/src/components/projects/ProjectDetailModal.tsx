import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, Edit2, FolderKanban, MessagesSquare, Trash2, X } from "lucide-react";
import type { Project, ProjectKind, RunNotificationLevel, T3ProjectMapping, Task } from "@bitig/core";
import { useRunProfiles } from "../../domain/run-profiles";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { Link } from "../../routing/Link";
import { newConversationHref } from "../conversations/conversation-model";
import type { ResolvedProjectActiveSession } from "./activeSessions";
import { ProjectDetailBody } from "./ProjectDetailBody";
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

type TabLabel = readonly [ProjectDetailTab, string];

/** The tabs this project offers, and the selected one; the selection resets when another project opens. */
function useProjectDetailTabs({ project, memoryEnabled, feedbackFormsEnabled }: ProjectDetailModalProps) {
  const [tabState, setTabState] = useState<{ readonly projectId: string; readonly tab: ProjectDetailTab }>({
    projectId: "",
    tab: "details",
  });
  const tabs: readonly TabLabel[] = [
    ["details", "Details"],
    ...(memoryEnabled ? [["memory", "Memory"] as const] : []),
    ...(feedbackFormsEnabled ? [["feedback", "Feedback"] as const] : []),
  ];
  const requested = tabState.projectId === project?.id ? tabState.tab : "details";
  return {
    tabs,
    activeTab: tabs.some(([tab]) => tab === requested) ? requested : "details",
    selectTab: (tab: ProjectDetailTab) => {
      setTabState({ projectId: project?.id ?? "", tab });
    },
  };
}

function useEscapeClose(isOpen: boolean, onClose: () => void) {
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
}

function ProjectDetailHeader({ project }: { readonly project: Project }) {
  return (
    <div className="mb-4 pr-6">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span
          className={`rounded-pill px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider ${KIND_COLORS[project.kind]}`}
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
  );
}

function ProjectDetailTabs({ tabs, activeTab, selectTab }: ReturnType<typeof useProjectDetailTabs>) {
  return (
    <div role="tablist" aria-label="Project sections" className="mb-4 flex gap-1 border-b border-rule">
      {tabs.map(([tab, label]) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={activeTab === tab}
          onClick={() => {
            selectTab(tab);
          }}
          className={`-mb-px border-b-2 px-3 py-1.5 text-xs font-semibold ${
            activeTab === tab ? "border-accent text-accent-ink" : "border-transparent text-ink-3 hover:text-ink"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

interface ArchiveRecoverButtonProps {
  readonly project: Project;
  readonly onClose: () => void;
  readonly onArchive: ((project: Project) => void) | undefined;
  readonly onRecover: ((project: Project) => void) | undefined;
}

function ArchiveRecoverButton({ project, onClose, onArchive, onRecover }: ArchiveRecoverButtonProps) {
  if (project.archived) {
    if (!onRecover) return null;
    return (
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
    );
  }
  if (!onArchive) return null;
  return (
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
  );
}

function ProjectDetailFooter(props: ProjectDetailModalProps & { readonly project: Project }) {
  const { project, onClose, onDelete, onArchive, onRecover, onSelectTasks, onEdit } = props;
  return (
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
      <ArchiveRecoverButton project={project} onClose={onClose} onArchive={onArchive} onRecover={onRecover} />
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
  );
}

function ProjectDetailTabContent({
  props,
  project,
  activeTab,
}: {
  readonly props: ProjectDetailModalProps;
  readonly project: Project;
  readonly activeTab: ProjectDetailTab;
}) {
  const { levels: runLevels } = useRunProfiles();

  if (activeTab === "memory") {
    return (
      <ProjectMemoryPanel
        key={`memory-${project.id}`}
        projectId={project.id}
        projectKey={project.key}
        tasks={props.tasks.filter((task) => task.projectId === project.id)}
        canEdit={Boolean(props.canEditMemory)}
        onNavigateTask={props.onClose}
      />
    );
  }
  if (activeTab === "feedback") {
    return (
      <ProjectFeedbackPanel
        key={`feedback-${project.id}`}
        projectId={project.id}
        canEdit={Boolean(props.canEditFeedbackForms)}
      />
    );
  }
  return (
    <ProjectDetailBody
      project={project}
      tasks={props.tasks}
      activeSessions={props.activeSessions ?? []}
      runLevels={runLevels}
      canManageHostFolder={Boolean(props.canManageHostFolder)}
      onMappingChange={props.onMappingChange}
      onNotificationLevelChange={props.onNotificationLevelChange}
      onClose={props.onClose}
    />
  );
}

export function ProjectDetailModal(props: ProjectDetailModalProps) {
  const { project, onClose } = props;
  const isOpen = project !== null;
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, isOpen);
  useEscapeClose(isOpen, onClose);
  const tabs = useProjectDetailTabs(props);
  if (!project) return null;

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
          tabs.activeTab === "memory" ? "max-w-2xl" : "max-w-lg"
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
        <ProjectDetailHeader project={project} />
        {tabs.tabs.length > 1 && <ProjectDetailTabs {...tabs} />}
        <ProjectDetailTabContent props={props} project={project} activeTab={tabs.activeTab} />
        <ProjectDetailFooter {...props} project={project} />
      </div>
    </div>
  );
}
