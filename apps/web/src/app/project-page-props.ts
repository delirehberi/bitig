import type { Project, T3ProjectMapping } from "@bitig/core";
import type { ProjectDetailPageProps } from "../components/projects/ProjectDetailPage";
import type { ResolvedProjectActiveSession } from "../components/projects/activeSessions";
import type { useProjectsModalAndHosts } from "../components/projects/useProjectsT3Hosts";
import type { ProjectDetailTab } from "../routing/router";
import type { WorkspaceState } from "./useWorkspaceState";

interface BuildArgs {
  readonly project: Project;
  readonly tab: ProjectDetailTab;
  readonly state: WorkspaceState;
  readonly activeSessions: readonly ResolvedProjectActiveSession[];
  readonly hostFolderEnabled: boolean;
  readonly modalAndHosts: ReturnType<typeof useProjectsModalAndHosts>;
  readonly setDeleteTarget: (project: Project) => void;
}

/** Builds the props for the connected project detail page from workspace state. */
export function buildProjectDetailPageProps(args: BuildArgs): ProjectDetailPageProps {
  const { project, tab, state, activeSessions, hostFolderEnabled, modalAndHosts, setDeleteTarget } = args;
  const { collections, nav, mode, currentRole } = state;

  return {
    project,
    tasks: collections.tasksState.tasks,
    activeSessions,
    tab,
    feedbackFormsEnabled: collections.feedbackForms,
    canEditFeedbackForms: currentRole !== "viewer",
    memoryEnabled: mode === "cloudflare",
    canEditMemory: currentRole !== "viewer",
    canManageHostFolder: hostFolderEnabled,
    onMappingChange: (projectId, nextMapping: T3ProjectMapping | undefined) => {
      modalAndHosts.setMappings((prev) =>
        nextMapping
          ? [...prev.filter((m) => m.projectId !== projectId), nextMapping]
          : prev.filter((m) => m.projectId !== projectId),
      );
    },
    onNotificationLevelChange: (p, runNotificationLevel) => {
      void collections.projectsState.updateProject(p.id, { runNotificationLevel });
    },
    onEdit: (p) => {
      modalAndHosts.openProjectModal(p);
    },
    onDelete: setDeleteTarget,
    onSelectTasks: nav.handleSelectProject,
    onArchive: (p) => {
      void collections.projectsState.updateProject(p.id, { archived: true });
    },
    onRecover: (p) => {
      void collections.projectsState.updateProject(p.id, { archived: false });
    },
  };
}
