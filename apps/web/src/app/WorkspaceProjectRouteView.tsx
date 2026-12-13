import { useState } from "react";
import type { Project } from "@bitig/core";
import { findProjectByRouteKey } from "../components/conversations/conversation-model";
import { DeleteProjectDialog } from "../components/projects/DeleteProjectDialog";
import { ProjectDetailPage } from "../components/projects/ProjectDetailPage";
import { ProjectModal } from "../components/projects/ProjectModal";
import { resolveProjectActiveSessions } from "../components/projects/activeSessions";
import { useProjectsModalAndHosts } from "../components/projects/useProjectsT3Hosts";
import { Link } from "../routing/Link";
import { hrefFor, navigate, type ProjectDetailTab } from "../routing/router";
import { buildProjectDetailPageProps } from "./project-page-props";
import type { WorkspaceState } from "./useWorkspaceState";

function useProjectPageDialogs(state: WorkspaceState) {
  const { collections, mode, currentRole } = state;
  const { projectsState, recentProjects } = collections;
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const hostFolderEnabled = mode === "cloudflare" && currentRole === "owner";
  const modalAndHosts = useProjectsModalAndHosts({
    projectCount: recentProjects.length,
    hostFolderEnabled,
    onCreateProject: projectsState.createProject,
    onUpdateProject: projectsState.updateProject,
  });

  return {
    deleteTarget,
    setDeleteTarget,
    hostFolderEnabled,
    modalAndHosts,
    onConfirmDelete: async (id: string) => {
      await projectsState.deleteProject(id);
      setDeleteTarget(null);
      navigate(hrefFor({ name: "projects" }));
    },
  };
}

function ProjectPageDialogs({ dialogs }: { readonly dialogs: ReturnType<typeof useProjectPageDialogs> }) {
  const { modalAndHosts, deleteTarget, hostFolderEnabled } = dialogs;
  return (
    <>
      <ProjectModal
        key={`${modalAndHosts.modalState.project?.id ?? "edit"}-${String(modalAndHosts.modalState.openKey)}`}
        isOpen={modalAndHosts.modalState.isOpen}
        project={modalAndHosts.modalState.project}
        onClose={modalAndHosts.closeProjectModal}
        onSubmit={modalAndHosts.handleModalSubmit}
        hostFolderEnabled={hostFolderEnabled && modalAndHosts.hostConnected}
        hosts={modalAndHosts.hosts.length > 0 ? modalAndHosts.hosts : undefined}
        isHostsLoading={modalAndHosts.isHostsLoading}
      />
      <DeleteProjectDialog
        isOpen={Boolean(deleteTarget)}
        project={deleteTarget}
        onClose={() => {
          dialogs.setDeleteTarget(null);
        }}
        onConfirm={dialogs.onConfirmDelete}
      />
    </>
  );
}

function ConnectedProjectDetailPage({
  project,
  tab,
  state,
}: {
  readonly project: Project;
  readonly tab: ProjectDetailTab;
  readonly state: WorkspaceState;
}) {
  const { collections } = state;
  const dialogs = useProjectPageDialogs(state);
  const activeSessions = resolveProjectActiveSessions(
    project,
    collections.tasksState.tasks,
    collections.t3State.runs,
    collections.t3State.activeSessions,
  );

  return (
    <>
      <ProjectDetailPage
        {...buildProjectDetailPageProps({
          project,
          tab,
          state,
          activeSessions,
          hostFolderEnabled: dialogs.hostFolderEnabled,
          modalAndHosts: dialogs.modalAndHosts,
          setDeleteTarget: dialogs.setDeleteTarget,
        })}
      />
      <ProjectPageDialogs dialogs={dialogs} />
    </>
  );
}

function MissingProjectAlert({ projectRef }: { readonly projectRef: string }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2"
    >
      <span>
        No project <span className="font-mono font-semibold text-ink">{projectRef}</span> was found. It may have been
        deleted, or its key changed.
      </span>
      <Link
        href={hrefFor({ name: "projects" })}
        className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:bg-paper-3 focus-visible:outline-focus"
      >
        Back to Projects
      </Link>
    </div>
  );
}

export function WorkspaceProjectRouteView({
  projectRef,
  tab,
  state,
}: {
  readonly projectRef: string;
  readonly tab: ProjectDetailTab | undefined;
  readonly state: WorkspaceState;
}) {
  const { projectsState, recentProjects } = state.collections;
  const project = findProjectByRouteKey(recentProjects, projectRef);

  if (projectsState.isLoading) {
    return (
      <p role="status" className="py-12 text-center text-sm text-ink-3">
        Loading project…
      </p>
    );
  }
  if (!project && projectsState.error === null) return <MissingProjectAlert projectRef={projectRef} />;
  if (!project) return null;
  return <ConnectedProjectDetailPage project={project} tab={tab ?? "details"} state={state} />;
}
