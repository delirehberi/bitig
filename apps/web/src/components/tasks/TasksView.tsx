import { useState } from "react";
import type { Task, TaskPriority } from "@bitig/core";
import { findTaskByRef, taskRef } from "../../domain/task-ref";
import { FeedbackTaskControlsContext } from "./feedback-task-controls";
import { navigate, taskPageHref } from "../../routing/router";
import { SHOW_SUBTASKS_STORAGE_KEY, readShowSubtasks, writeShowSubtasks } from "./tasks-view/subtasks-storage";
import { useFeedbackReviewActions } from "./tasks-view/useFeedbackReviewActions";
import { TasksViewHeader, TasksViewToolbar } from "./tasks-view/TasksViewToolbar";
import { BulkFeedbackActionsBar, MissingTaskAlert, TasksErrorBanners } from "./tasks-view/TasksViewAlerts";
import { TasksMainBody, TasksViewDialogs } from "./tasks-view/TasksViewBody";
import { useTaskModalState, useTasksViewMutations } from "./tasks-view/useTasksViewMutations";
import { deriveFilteredView, useTasksViewIndexes, type TasksViewProps } from "./tasks-view/tasks-view-model";

export { SHOW_SUBTASKS_STORAGE_KEY };

function useTasksViewController(props: TasksViewProps) {
  const [viewMode, setViewMode] = useState<"board" | "list">("board");
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | "">("");
  const [feedbackOnly, setFeedbackOnly] = useState(false);
  const [localStalledOnly, setLocalStalledOnly] = useState(false);
  const [showSubtasks, setShowSubtasks] = useState<boolean>(() => readShowSubtasks());
  const modal = useTaskModalState();
  const flags = {
    showSubtasks,
    needsHumanOnly: props.needsHumanOnly ?? false,
    awaitingApprovalOnly: props.awaitingApprovalOnly ?? false,
    feedbackOnly,
    blockedOnly: props.blockedOnly ?? false,
    stalledOnly: props.stalledOnly ?? localStalledOnly,
    priorityFilter,
  };
  const idx = useTasksViewIndexes(props);
  const { counts, filteredTasks } = deriveFilteredView(props, idx, flags);
  const fb = useFeedbackReviewActions(props.feedbackApi, flags.awaitingApprovalOnly, filteredTasks);
  const mut = useTasksViewMutations({
    editingTask: modal.modalState.task,
    storage: props.storage,
    onSaveTask: props.onSaveTask,
    onUpdateTask: props.onUpdateTask,
    onCompleteTask: props.onCompleteTask,
  });

  return {
    ...flags,
    viewMode,
    setViewMode,
    setPriorityFilter,
    setFeedbackOnly,
    setLocalStalledOnly,
    setShowSubtasks,
    modal,
    idx,
    counts,
    filteredTasks,
    fb,
    mut,
  };
}

type TasksViewController = ReturnType<typeof useTasksViewController>;

function TasksViewToolbarRow(props: { readonly viewProps: TasksViewProps; readonly ctrl: TasksViewController }) {
  const { viewProps: p, ctrl: c } = props;
  return (
    <TasksViewToolbar
      projects={p.projects}
      selectedProjectId={p.selectedProjectId}
      onSelectProject={p.onSelectProject}
      priorityFilter={c.priorityFilter}
      onPriorityFilterChange={c.setPriorityFilter}
      counts={c.counts}
      needsHumanOnly={c.needsHumanOnly}
      onToggleNeedsHuman={() => {
        p.onNeedsHumanOnlyChange?.(!c.needsHumanOnly);
      }}
      awaitingApprovalOnly={c.awaitingApprovalOnly}
      onToggleAwaitingApproval={() => {
        p.onAwaitingApprovalOnlyChange?.(!c.awaitingApprovalOnly);
      }}
      feedbackOnly={c.feedbackOnly}
      onToggleFeedbackOnly={() => {
        c.setFeedbackOnly(!c.feedbackOnly);
      }}
      blockedOnly={c.blockedOnly}
      onToggleBlockedOnly={() => {
        p.onBlockedOnlyChange?.(!c.blockedOnly);
      }}
      stalledOnly={c.stalledOnly}
      onToggleStalledOnly={() => {
        if (p.onStalledOnlyChange) p.onStalledOnlyChange(!c.stalledOnly);
        else c.setLocalStalledOnly((prev) => !prev);
      }}
      effectiveHierarchyMode={c.idx.effectiveHierarchyMode}
      showSubtasks={c.showSubtasks}
      onToggleShowSubtasks={() => {
        c.setShowSubtasks((prev) => {
          writeShowSubtasks(!prev);
          return !prev;
        });
      }}
      viewMode={c.viewMode}
      onViewModeChange={c.setViewMode}
    />
  );
}

function TasksViewUpperSection(props: {
  readonly viewProps: TasksViewProps;
  readonly ctrl: ReturnType<typeof useTasksViewController>;
  readonly viewTaskMissing: boolean;
}) {
  const { viewProps: p, ctrl: c, viewTaskMissing } = props;
  return (
    <>
      <TasksViewHeader
        hasProjects={p.projects.length > 0}
        onNewTask={() => {
          c.modal.openTaskModal(null);
        }}
      />
      <TasksViewToolbarRow viewProps={p} ctrl={c} />
      <TasksErrorBanners error={p.error} feedbackError={c.fb.feedbackError} />
      <BulkFeedbackActionsBar
        selectedFeedback={c.fb.selectedFeedback}
        onRejectSelected={() => {
          c.fb.rejectFeedbackTasks(c.fb.selectedFeedback);
        }}
        onSpamSelected={() => {
          c.fb.markFeedbackTasksAsSpam(c.fb.selectedFeedback);
        }}
        onClearSelection={c.fb.clearFeedbackSelection}
      />
      {viewTaskMissing && (
        <MissingTaskAlert
          viewTaskRef={p.viewTaskRef}
          onDismiss={() => {
            p.onViewTaskChange(undefined);
          }}
        />
      )}
    </>
  );
}

interface TasksViewDialogsBlockProps {
  readonly props: TasksViewProps;
  readonly c: TasksViewController;
  readonly viewTask: Task | null;
}

function buildDialogCloseHandlers(props: TasksViewProps, c: TasksViewController) {
  return {
    onCloseViewTask: () => {
      props.onViewTaskChange(undefined);
    },
    onCloseMerge: () => {
      c.fb.setMergeSource(null);
    },
    onCloseBlocked: () => {
      c.mut.setBlockedChange(null);
    },
    onCloseDelete: () => {
      c.mut.setDeleteTarget(null);
    },
  };
}

function TasksViewDialogsBlock({ props, c, viewTask }: TasksViewDialogsBlockProps) {
  const closeHandlers = buildDialogCloseHandlers(props, c);
  return (
    <TasksViewDialogs
      viewTask={viewTask}
      tasks={props.tasks}
      projects={props.projects}
      agentRuns={props.agentRuns}
      activeSessions={props.activeSessions}
      umbrellaIndex={c.idx.umbrellaIndex}
      mentionIndex={c.idx.mentionIndex}
      effectiveHierarchyMode={c.idx.effectiveHierarchyMode}
      selectedProjectId={props.selectedProjectId}
      storage={props.storage}
      feedbackApi={props.feedbackApi}
      modalState={c.modal.modalState}
      onCloseModal={c.modal.closeTaskModal}
      onModalSubmit={c.mut.handleModalSubmit}
      onOpenEditModal={c.modal.openTaskModal}
      onRequestDelete={c.mut.setDeleteTarget}
      onComplete={c.mut.handleComplete}
      onStatusChange={c.mut.handleStatusChange}
      onUpdateTask={props.onUpdateTask}
      onApprove={c.mut.handleApprove}
      onMoveToBacklog={c.mut.handleMoveToBacklog}
      mergeSource={c.fb.mergeSource}
      onConfirmMerge={c.fb.mergeFeedback}
      blockedChange={c.mut.blockedChange}
      deleteTarget={c.mut.deleteTarget}
      onConfirmDelete={props.onDeleteTask}
      {...closeHandlers}
    />
  );
}

export function TasksView(props: TasksViewProps) {
  const c = useTasksViewController(props);
  const viewTask =
    props.viewTaskRef === undefined ? null : (findTaskByRef(props.viewTaskRef, props.projects, props.tasks) ?? null);
  const viewTaskMissing =
    props.viewTaskRef !== undefined && viewTask === null && !props.isLoading && props.error === null;

  return (
    <FeedbackTaskControlsContext.Provider value={c.fb.feedbackControls}>
      <div className="flex flex-col gap-6">
        <TasksViewUpperSection viewProps={props} ctrl={c} viewTaskMissing={viewTaskMissing} />
        <TasksMainBody
          isLoading={props.isLoading}
          viewMode={c.viewMode}
          tasks={c.filteredTasks}
          allTasks={props.tasks}
          projects={props.projects}
          agentRuns={props.agentRuns}
          activeSessions={props.activeSessions}
          umbrellaChildren={props.umbrellaChildren}
          umbrellaIndex={c.idx.umbrellaIndex}
          hierarchyMode={c.idx.effectiveHierarchyMode}
          showProject={!props.selectedProjectId}
          onView={(t) => {
            navigate(taskPageHref(taskRef(t, props.projects)));
          }}
          onEdit={c.modal.openTaskModal}
          onDelete={c.mut.setDeleteTarget}
          onComplete={c.mut.handleComplete}
          onStatusChange={(t, s) => {
            void c.mut.handleStatusChange(t, s);
          }}
          onApprove={c.mut.handleApprove}
          onMoveToBacklog={c.mut.handleMoveToBacklog}
          onMove={(moves) => {
            void c.mut.handleMove(moves);
          }}
        />
        <TasksViewDialogsBlock props={props} c={c} viewTask={viewTask} />
      </div>
    </FeedbackTaskControlsContext.Provider>
  );
}
