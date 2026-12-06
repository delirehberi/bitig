import { dependencyLinks, hierarchyLinks } from "@bitig/core";
import { BlockedTaskDialog } from "../components/tasks/BlockedTaskDialog";
import { DeleteTaskDialog } from "../components/tasks/DeleteTaskDialog";
import { TaskDetailModal } from "../components/tasks/TaskDetailModal";
import { TaskModal } from "../components/tasks/TaskModal";
import type { WorkspaceState } from "./useWorkspaceState";

function ConnectedTaskDetailModal({ state }: { readonly state: WorkspaceState }) {
  const { collections, taskLookup, modals, nav } = state;
  const { viewTask, umbrellaIndex, mentionIndex, hierarchyMode } = taskLookup;
  const { tasks, updateTask, completeTask } = collections.tasksState;
  const { recentProjects, storage, t3State } = collections;
  const closeOverlay = () => {
    nav.handleViewTask(undefined);
  };

  return (
    <TaskDetailModal
      task={viewTask}
      projects={recentProjects}
      tasks={tasks}
      agentRun={viewTask ? t3State.runs.find((r) => r.taskId === viewTask.id) : undefined}
      agentRuns={t3State.runs}
      activeSessions={t3State.activeSessions}
      isUmbrella={Boolean(viewTask && umbrellaIndex?.isUmbrella(viewTask.id))}
      hierarchy={viewTask ? hierarchyLinks(viewTask, tasks, recentProjects) : undefined}
      hierarchyMode={hierarchyMode}
      onClose={closeOverlay}
      onEdit={(t) => {
        closeOverlay();
        modals.openEditTask(t);
      }}
      onDelete={(t) => {
        closeOverlay();
        modals.setDeleteTarget(t);
      }}
      onComplete={(t) => void modals.confirmIfBlocked(t, "done", (choice) => completeTask(t.id, choice))}
      onArchive={(t) => {
        closeOverlay();
        void updateTask(t.id, { status: "archived" });
      }}
      onChecklistChange={(t, checklist) => updateTask(t.id, { checklist })}
      onNeedsHumanResolve={(t) => void updateTask(t.id, { needsHuman: null })}
      onApprove={(t) => void updateTask(t.id, { pendingApproval: null, status: "todo" })}
      onNotificationLevelChange={(t, runNotificationLevel) => updateTask(t.id, { runNotificationLevel })}
      onRoleChange={(t, roleId) => updateTask(t.id, { roleId })}
      onMoveToBacklog={(t) => void updateTask(t.id, { pendingApproval: true, status: "todo" })}
      storage={storage}
      links={viewTask && mentionIndex ? mentionIndex.linksFor(viewTask) : undefined}
      dependencies={viewTask ? dependencyLinks(viewTask, tasks, recentProjects) : undefined}
    />
  );
}

export function WorkspaceOverlays({ state }: { readonly state: WorkspaceState }) {
  if (state.routeFlags.activeTab === "tasks") return null;
  const { collections, routeFlags, taskLookup, modals } = state;
  const { editModalState } = modals;

  return (
    <>
      <ConnectedTaskDetailModal state={state} />
      <TaskModal
        key={`${editModalState.task?.id ?? "new"}-${String(editModalState.openKey)}`}
        isOpen={editModalState.isOpen}
        task={editModalState.task}
        projects={collections.recentProjects}
        defaultProjectId={routeFlags.selectedProjectId ?? taskLookup.pageTask?.projectId}
        tasks={collections.tasksState.tasks}
        storage={collections.storage}
        onClose={modals.closeEditModal}
        onSubmit={modals.handleEditModalSubmit}
      />
      <BlockedTaskDialog
        change={modals.blockedChange}
        onClose={() => {
          modals.setBlockedChange(null);
        }}
      />
      <DeleteTaskDialog
        isOpen={Boolean(modals.deleteTarget)}
        task={modals.deleteTarget}
        onClose={() => {
          modals.setDeleteTarget(null);
        }}
        onConfirm={modals.handleDeleteTask}
      />
    </>
  );
}
