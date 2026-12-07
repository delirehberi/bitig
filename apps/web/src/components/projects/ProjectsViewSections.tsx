import type { Project, T3HostConnectionStatus, T3ProjectMapping, Task, UpdateProjectInput } from "@bitig/core";
import type { ResolvedProjectActiveSession } from "./activeSessions";
import { DeleteProjectDialog } from "./DeleteProjectDialog";
import { ProjectCard } from "./ProjectCard";
import { ProjectDetailModal } from "./ProjectDetailModal";
import { ProjectModal } from "./ProjectModal";
import { ProjectsEmptyState, ProjectsLoadingGrid } from "./ProjectsEmptyState";
import { resolveBoundHostDisplay } from "./projects-view-model";
import type { useProjectsModalAndHosts } from "./useProjectsT3Hosts";

export interface ProjectsGridSectionProps {
  readonly isLoading: boolean;
  readonly filteredProjects: readonly Project[];
  readonly tasks: Task[];
  readonly activeSessionsByProject: ReadonlyMap<string, ResolvedProjectActiveSession[]>;
  readonly mappings: readonly T3ProjectMapping[];
  readonly hosts: readonly T3HostConnectionStatus[];
  readonly hasActiveFilters: boolean;
  readonly hasCategoryFilters: boolean;
  readonly isArchivedView: boolean;
  readonly searchQuery: string;
  readonly onCreateFirstProject: () => void;
  readonly onClearFilters: () => void;
  readonly onViewProject: (project: Project) => void;
  readonly onEditProject: (project: Project) => void;
  readonly onUpdateProject: (id: string, patch: UpdateProjectInput) => Promise<Project>;
  readonly onDeleteTarget: (project: Project) => void;
  readonly onSelectProject: (projectId: string) => void;
}

export function ProjectsGridSection(props: ProjectsGridSectionProps) {
  if (props.isLoading) return <ProjectsLoadingGrid />;
  if (props.filteredProjects.length === 0) {
    return (
      <ProjectsEmptyState
        hasActiveFilters={props.hasActiveFilters}
        hasCategoryFilters={props.hasCategoryFilters}
        isArchivedView={props.isArchivedView}
        searchQuery={props.searchQuery}
        onCreateFirstProject={props.onCreateFirstProject}
        onClearFilters={props.onClearFilters}
      />
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {props.filteredProjects.map((project) => (
        <ProjectCard
          key={project.id}
          project={project}
          tasks={props.tasks}
          activeSessions={props.activeSessionsByProject.get(project.id) ?? []}
          boundHost={resolveBoundHostDisplay(project.id, props.mappings, props.hosts)}
          onView={props.onViewProject}
          onEdit={props.onEditProject}
          onArchive={(p) => {
            void props.onUpdateProject(p.id, { archived: true });
          }}
          onRecover={(p) => {
            void props.onUpdateProject(p.id, { archived: false });
          }}
          onDelete={props.onDeleteTarget}
          onSelect={props.onSelectProject}
        />
      ))}
    </div>
  );
}

export interface ProjectsDialogsProps {
  readonly viewProject: Project | null;
  readonly deleteTarget: Project | null;
  readonly tasks: Task[];
  readonly activeSessionsByProject: ReadonlyMap<string, ResolvedProjectActiveSession[]>;
  readonly hostFolderEnabled: boolean;
  readonly feedbackFormsEnabled: boolean;
  readonly canEditFeedbackForms: boolean;
  readonly memoryEnabled: boolean;
  readonly canEditMemory: boolean;
  readonly modalAndHosts: ReturnType<typeof useProjectsModalAndHosts>;
  readonly onCloseView: () => void;
  readonly onCloseDelete: () => void;
  readonly onSetDeleteTarget: (project: Project | null) => void;
  readonly onUpdateProject: (id: string, patch: UpdateProjectInput) => Promise<Project>;
  readonly onDeleteProject: (id: string) => Promise<void>;
  readonly onSelectProject: (projectId: string) => void;
}

function BoundProjectDetailModal(props: ProjectsDialogsProps) {
  const { modalAndHosts, viewProject } = props;
  const viewSessions = viewProject ? (props.activeSessionsByProject.get(viewProject.id) ?? []) : [];
  return (
    <ProjectDetailModal
      project={viewProject}
      tasks={props.tasks}
      activeSessions={viewSessions}
      canManageHostFolder={props.hostFolderEnabled}
      feedbackFormsEnabled={props.feedbackFormsEnabled}
      canEditFeedbackForms={props.canEditFeedbackForms}
      memoryEnabled={props.memoryEnabled}
      canEditMemory={props.canEditMemory}
      onMappingChange={(projectId, nextMapping) => {
        modalAndHosts.setMappings((prev) =>
          nextMapping
            ? [...prev.filter((m) => m.projectId !== projectId), nextMapping]
            : prev.filter((m) => m.projectId !== projectId),
        );
      }}
      onNotificationLevelChange={(p, runNotificationLevel) => props.onUpdateProject(p.id, { runNotificationLevel })}
      onClose={props.onCloseView}
      onEdit={(p) => {
        props.onCloseView();
        modalAndHosts.openProjectModal(p);
      }}
      onArchive={(p) => {
        void props.onUpdateProject(p.id, { archived: true });
      }}
      onRecover={(p) => {
        void props.onUpdateProject(p.id, { archived: false });
      }}
      onDelete={(p) => {
        props.onCloseView();
        props.onSetDeleteTarget(p);
      }}
      onSelectTasks={props.onSelectProject}
    />
  );
}

export function ProjectsDialogs(props: ProjectsDialogsProps) {
  const { modalAndHosts } = props;
  return (
    <>
      <BoundProjectDetailModal {...props} />
      {/* Keyed so each open remounts the form; its fields are seeded from `project` only on mount. */}
      <ProjectModal
        key={`${modalAndHosts.modalState.project?.id ?? "new"}-${String(modalAndHosts.modalState.openKey)}`}
        isOpen={modalAndHosts.modalState.isOpen}
        project={modalAndHosts.modalState.project}
        onClose={modalAndHosts.closeProjectModal}
        onSubmit={modalAndHosts.handleModalSubmit}
        hostFolderEnabled={props.hostFolderEnabled && modalAndHosts.hostConnected}
        hosts={modalAndHosts.hosts.length > 0 ? modalAndHosts.hosts : undefined}
        isHostsLoading={modalAndHosts.isHostsLoading}
      />
      <DeleteProjectDialog
        isOpen={Boolean(props.deleteTarget)}
        project={props.deleteTarget}
        onClose={props.onCloseDelete}
        onConfirm={props.onDeleteProject}
      />
    </>
  );
}
