import { useMemo, useState } from "react";
import type {
  AgentRun,
  CreateProjectInput,
  Project,
  ProjectKind,
  T3ProjectActiveSession,
  Task,
  UpdateProjectInput,
} from "@bitig/core";
import { useT3Runs } from "../../hooks/useT3Runs";
import { resolveProjectActiveSessions, type ResolvedProjectActiveSession } from "./activeSessions";
import { HostFolderNoticeBanner, ProjectsFilterBar, ProjectsViewHeader } from "./ProjectsFilterBar";
import { ProjectsDialogs, ProjectsGridSection } from "./ProjectsViewSections";
import {
  countActiveT3Projects,
  countNeedsHumanProjects,
  filterProjects,
  hasActiveCategoryFilters,
  type ProjectFilterState,
  type ProjectT3Filter,
  type ProjectTaskFilter,
} from "./projects-view-model";
import { useProjectsModalAndHosts, type HostFolderNotice } from "./useProjectsT3Hosts";

interface ProjectsViewProps {
  readonly projects: Project[];
  readonly tasks: Task[];
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly onCreateProject: (input: CreateProjectInput) => Promise<Project>;
  readonly onUpdateProject: (id: string, patch: UpdateProjectInput) => Promise<Project>;
  readonly onDeleteProject: (id: string) => Promise<void>;
  readonly onSelectProject: (projectId: string) => void;
  readonly searchQuery: string;
  readonly archivedView?: boolean;
  readonly onArchivedViewChange?: (archived: boolean) => void;
  readonly agentRuns?: readonly AgentRun[] | undefined;
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  /**
   * Lets the New Project dialog register a folder on the T3 host (#BIT-148). Pass true only
   * for an organisation owner in Cloudflare mode; the field then appears once a T3 host is
   * confirmed connected.
   */
  readonly hostFolderEnabled?: boolean;
  /** Shows the project Feedback tab (cloudflare mode). */
  readonly feedbackFormsEnabled?: boolean;
  /** Lets editors and above manage feedback forms; viewers see the tab read-only. */
  readonly canEditFeedbackForms?: boolean;
  /** Shows the project Memory tab (cloudflare mode, #BIT-234). */
  readonly memoryEnabled?: boolean;
  /** Lets editors and above manage project memory; viewers see the tab read-only. */
  readonly canEditMemory?: boolean;
}

function useProjectFilters() {
  const [kindFilter, setKindFilter] = useState<ProjectKind | "">("");
  const [taskFilter, setTaskFilter] = useState<ProjectTaskFilter>("");
  const [t3Filter, setT3Filter] = useState<ProjectT3Filter>("");
  const [needsHumanOnly, setNeedsHumanOnly] = useState(false);
  const filters: ProjectFilterState = { kindFilter, taskFilter, t3Filter, needsHumanOnly };

  function clearFilters() {
    setKindFilter("");
    setTaskFilter("");
    setT3Filter("");
    setNeedsHumanOnly(false);
  }

  return {
    filters,
    setKindFilter,
    setTaskFilter,
    setT3Filter,
    toggleNeedsHuman: () => {
      setNeedsHumanOnly((prev) => !prev);
    },
    clearFilters,
  };
}

function useActiveSessionsMap(
  projects: readonly Project[],
  tasks: readonly Task[],
  agentRunsProp: readonly AgentRun[] | undefined,
  activeSessionsProp: readonly T3ProjectActiveSession[] | undefined,
) {
  const t3Runs = useT3Runs({
    enabled: agentRunsProp === undefined && activeSessionsProp === undefined,
  });
  const effectiveRuns = agentRunsProp ?? t3Runs.runs;
  const effectiveSessions = activeSessionsProp ?? t3Runs.activeSessions;

  const activeSessionsByProject = useMemo(() => {
    const map = new Map<string, ResolvedProjectActiveSession[]>();
    for (const project of projects) {
      map.set(project.id, resolveProjectActiveSessions(project, tasks, effectiveRuns, effectiveSessions));
    }
    return map;
  }, [projects, tasks, effectiveRuns, effectiveSessions]);

  return { t3Runs, activeSessionsByProject };
}

function useProjectsViewController(props: ProjectsViewProps) {
  const [localArchivedView, setLocalArchivedView] = useState(false);
  const isArchivedView = props.archivedView ?? localArchivedView;
  const setArchivedView = props.onArchivedViewChange ?? setLocalArchivedView;

  const filterCtrl = useProjectFilters();
  const { t3Runs, activeSessionsByProject } = useActiveSessionsMap(
    props.projects,
    props.tasks,
    props.agentRuns,
    props.activeSessions,
  );
  const modalAndHosts = useProjectsModalAndHosts({
    projectCount: props.projects.length,
    hostFolderEnabled: Boolean(props.hostFolderEnabled),
    onCreateProject: props.onCreateProject,
    onUpdateProject: props.onUpdateProject,
  });

  const activeProjects = props.projects.filter((p) => !p.archived);
  const archivedProjects = props.projects.filter((p) => p.archived === true);
  const hasCategoryFilters = !isArchivedView && hasActiveCategoryFilters(filterCtrl.filters);
  const filteredProjects = filterProjects({
    projects: isArchivedView ? archivedProjects : activeProjects,
    isArchivedView,
    tasks: props.tasks,
    activeSessionsByProject,
    filters: filterCtrl.filters,
    searchQuery: props.searchQuery,
  });

  return {
    isArchivedView,
    setArchivedView,
    filterCtrl,
    t3Runs,
    activeSessionsByProject,
    modalAndHosts,
    activeProjects,
    archivedProjects,
    hasCategoryFilters,
    hasActiveFilters: Boolean(hasCategoryFilters || props.searchQuery),
    filteredProjects,
  };
}

function ProjectsAlerts({
  error,
  notice,
  onDismissNotice,
}: {
  readonly error: string | null;
  readonly notice: HostFolderNotice | null;
  readonly onDismissNotice: () => void;
}) {
  return (
    <>
      {error && (
        <div
          role="alert"
          className="rounded-md border border-danger/30 bg-danger-soft p-4 text-sm font-medium text-danger"
        >
          {error}
        </div>
      )}
      {notice && <HostFolderNoticeBanner notice={notice} onDismiss={onDismissNotice} />}
    </>
  );
}

interface ViewSectionArgs {
  readonly props: ProjectsViewProps;
  readonly ctrl: ReturnType<typeof useProjectsViewController>;
}

function ProjectsTopSection({ props, ctrl }: ViewSectionArgs) {
  return (
    <>
      <ProjectsViewHeader
        isArchivedView={ctrl.isArchivedView}
        archivedCount={ctrl.archivedProjects.length}
        onSetArchivedView={ctrl.setArchivedView}
        onNewProject={() => {
          ctrl.modalAndHosts.openProjectModal(null);
        }}
      />
      {!ctrl.isArchivedView && ctrl.activeProjects.length > 0 && (
        <ProjectsFilterBar
          activeCount={ctrl.activeProjects.length}
          activeT3ProjectCount={countActiveT3Projects(ctrl.activeProjects, ctrl.activeSessionsByProject)}
          needsHumanProjectCount={countNeedsHumanProjects(ctrl.activeProjects, props.tasks)}
          filters={ctrl.filterCtrl.filters}
          isRefreshingT3={ctrl.t3Runs.isRefreshing}
          onKindChange={ctrl.filterCtrl.setKindFilter}
          onTaskFilterChange={ctrl.filterCtrl.setTaskFilter}
          onT3FilterChange={ctrl.filterCtrl.setT3Filter}
          onToggleNeedsHuman={ctrl.filterCtrl.toggleNeedsHuman}
          onRefreshT3={() => {
            void ctrl.t3Runs.refresh();
          }}
        />
      )}
      <ProjectsAlerts
        error={props.error}
        notice={ctrl.modalAndHosts.hostFolderNotice}
        onDismissNotice={() => {
          ctrl.modalAndHosts.setHostFolderNotice(null);
        }}
      />
    </>
  );
}

function BoundProjectsGrid({
  props,
  ctrl,
  onViewProject,
  onDeleteTarget,
}: ViewSectionArgs & {
  readonly onViewProject: (project: Project) => void;
  readonly onDeleteTarget: (project: Project) => void;
}) {
  return (
    <ProjectsGridSection
      isLoading={props.isLoading}
      filteredProjects={ctrl.filteredProjects}
      tasks={props.tasks}
      activeSessionsByProject={ctrl.activeSessionsByProject}
      mappings={ctrl.modalAndHosts.mappings}
      hosts={ctrl.modalAndHosts.hosts}
      hasActiveFilters={ctrl.hasActiveFilters}
      hasCategoryFilters={ctrl.hasCategoryFilters}
      isArchivedView={ctrl.isArchivedView}
      searchQuery={props.searchQuery}
      onCreateFirstProject={() => {
        ctrl.modalAndHosts.openProjectModal(null);
      }}
      onClearFilters={ctrl.filterCtrl.clearFilters}
      onViewProject={onViewProject}
      onEditProject={(p) => {
        ctrl.modalAndHosts.openProjectModal(p);
      }}
      onUpdateProject={props.onUpdateProject}
      onDeleteTarget={onDeleteTarget}
      onSelectProject={props.onSelectProject}
    />
  );
}

export function ProjectsView(props: ProjectsViewProps) {
  const ctrl = useProjectsViewController(props);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [viewProjectId, setViewProjectId] = useState<string | null>(null);
  const viewProject = props.projects.find((p) => p.id === viewProjectId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <ProjectsTopSection props={props} ctrl={ctrl} />
      <BoundProjectsGrid
        props={props}
        ctrl={ctrl}
        onViewProject={(p) => {
          setViewProjectId(p.id);
        }}
        onDeleteTarget={setDeleteTarget}
      />
      <ProjectsDialogs
        viewProject={viewProject}
        deleteTarget={deleteTarget}
        tasks={props.tasks}
        activeSessionsByProject={ctrl.activeSessionsByProject}
        hostFolderEnabled={Boolean(props.hostFolderEnabled)}
        feedbackFormsEnabled={Boolean(props.feedbackFormsEnabled)}
        canEditFeedbackForms={Boolean(props.canEditFeedbackForms)}
        memoryEnabled={Boolean(props.memoryEnabled)}
        canEditMemory={Boolean(props.canEditMemory)}
        modalAndHosts={ctrl.modalAndHosts}
        onCloseView={() => {
          setViewProjectId(null);
        }}
        onCloseDelete={() => {
          setDeleteTarget(null);
        }}
        onSetDeleteTarget={setDeleteTarget}
        onUpdateProject={props.onUpdateProject}
        onDeleteProject={props.onDeleteProject}
        onSelectProject={props.onSelectProject}
      />
    </div>
  );
}
