import { dependencyLinks, hierarchyLinks, type Task } from "@bitig/core";
import { TaskDetailPage } from "../components/tasks/TaskDetailPage";
import { Link } from "../routing/Link";
import { hrefFor } from "../routing/router";
import type { WorkspaceState } from "./useWorkspaceState";

function ConnectedTaskDetailPage({ task, state }: { readonly task: Task; readonly state: WorkspaceState }) {
  const { collections, taskLookup, modals } = state;
  const { tasks, updateTask, completeTask } = collections.tasksState;
  const { runs: agentRuns, activeSessions } = collections.t3State;
  const { recentProjects, storage, feedbackApi } = collections;

  return (
    <TaskDetailPage
      task={task}
      feedbackApi={feedbackApi}
      projects={recentProjects}
      tasks={tasks}
      agentRun={agentRuns.find((r) => r.taskId === task.id)}
      agentRuns={agentRuns}
      activeSessions={activeSessions}
      isUmbrella={taskLookup.umbrellaIndex ? taskLookup.umbrellaIndex.isUmbrella(task.id) : false}
      hierarchy={hierarchyLinks(task, tasks, recentProjects)}
      hierarchyMode={taskLookup.hierarchyMode}
      onEdit={modals.openEditTask}
      onDelete={modals.setDeleteTarget}
      onComplete={(t) => {
        void modals.confirmIfBlocked(t, "done", (choice) => completeTask(t.id, choice));
      }}
      onStatusChange={(t, status) => {
        void modals.confirmIfBlocked(t, status, (choice) => updateTask(t.id, { status }, choice));
      }}
      onArchive={(t) => {
        void updateTask(t.id, { status: "archived" });
      }}
      onChecklistChange={(t, checklist) => updateTask(t.id, { checklist })}
      onNeedsHumanResolve={(t) => {
        void updateTask(t.id, { needsHuman: null });
      }}
      onApprove={(t) => {
        void updateTask(t.id, { pendingApproval: null, status: "todo" });
      }}
      onNotificationLevelChange={(t, runNotificationLevel) => updateTask(t.id, { runNotificationLevel })}
      onRoleChange={(t, roleId) => updateTask(t.id, { roleId })}
      onMoveToBacklog={(t) => {
        void updateTask(t.id, { pendingApproval: true, status: "todo" });
      }}
      storage={storage}
      links={taskLookup.mentionIndex ? taskLookup.mentionIndex.linksFor(task) : undefined}
      dependencies={dependencyLinks(task, tasks, recentProjects)}
    />
  );
}

export function WorkspaceTaskRouteView({
  taskRef,
  state,
}: {
  readonly taskRef: string;
  readonly state: WorkspaceState;
}) {
  if (state.collections.tasksState.isLoading) {
    return (
      <p role="status" className="py-12 text-center text-sm text-ink-3">
        Loading task…
      </p>
    );
  }
  if (state.taskLookup.pageTaskMissing) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2"
      >
        <span>
          No task <span className="font-mono font-semibold text-ink">{taskRef}</span> was found. It may have been
          deleted, or its project key changed.
        </span>
        <Link
          href={hrefFor({ name: "tasks" })}
          className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:bg-paper-3 focus-visible:outline-focus"
        >
          Back to Tasks
        </Link>
      </div>
    );
  }
  if (state.taskLookup.pageTask) {
    return <ConnectedTaskDetailPage task={state.taskLookup.pageTask} state={state} />;
  }
  return null;
}
