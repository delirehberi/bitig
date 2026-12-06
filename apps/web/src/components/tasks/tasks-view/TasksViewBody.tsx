import {
  dependencyLinks,
  hierarchyLinks,
  type AgentRun,
  type AgentRunChild,
  type CreateTaskInput,
  type HierarchyMode,
  type Project,
  type StorageProvider,
  type T3ProjectActiveSession,
  type Task,
  type TaskStatus,
  type UmbrellaIndex,
  type UpdateTaskInput,
  type buildMentionIndex,
} from "@bitig/core";
import type { TaskFeedbackClient } from "@bitig/api-client";
import type { AddAttachmentFileInput } from "../../../hooks/useAttachments";
import { TaskBoard, type TaskMove } from "../TaskBoard";
import { TaskList } from "../TaskList";
import { TaskDetailModal } from "../TaskDetailModal";
import { TaskModal } from "../TaskModal";
import { DeleteTaskDialog } from "../DeleteTaskDialog";
import { BlockedTaskDialog, type BlockedStatusChange } from "../BlockedTaskDialog";
import { FeedbackMergeDialog } from "../FeedbackMergeDialog";

type MentionIndex = ReturnType<typeof buildMentionIndex>;

export interface TasksMainBodyProps {
  readonly isLoading: boolean;
  readonly viewMode: "board" | "list";
  readonly tasks: Task[];
  readonly allTasks: Task[];
  readonly projects: Project[];
  readonly agentRuns: readonly AgentRun[] | undefined;
  readonly activeSessions: readonly T3ProjectActiveSession[] | undefined;
  readonly umbrellaChildren: readonly AgentRunChild[] | undefined;
  readonly umbrellaIndex: UmbrellaIndex;
  readonly hierarchyMode: HierarchyMode;
  readonly showProject: boolean;
  readonly onView: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onApprove: (task: Task) => void;
  readonly onMoveToBacklog: (task: Task) => void;
  readonly onMove: (moves: readonly TaskMove[]) => void;
}

export function TasksMainBody(props: TasksMainBodyProps) {
  const { isLoading, viewMode, onMove, ...shared } = props;
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-64 animate-pulse rounded-lg border border-rule bg-paper-2" />
        ))}
      </div>
    );
  }
  if (shared.projects.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-rule bg-paper-2 p-12 text-center">
        <h3 className="m-0 font-display text-base font-bold text-ink">No projects yet</h3>
        <p className="m-0 mt-1 max-w-sm text-xs text-ink-2">
          Every task belongs to a project. Please create a project first before adding tasks.
        </p>
      </div>
    );
  }
  return viewMode === "board" ? <TaskBoard {...shared} onMove={onMove} /> : <TaskList {...shared} />;
}

export interface TasksViewDialogsProps {
  readonly viewTask: Task | null;
  readonly tasks: Task[];
  readonly projects: Project[];
  readonly agentRuns: readonly AgentRun[] | undefined;
  readonly activeSessions: readonly T3ProjectActiveSession[] | undefined;
  readonly umbrellaIndex: UmbrellaIndex;
  readonly mentionIndex: MentionIndex;
  readonly effectiveHierarchyMode: HierarchyMode;
  readonly selectedProjectId: string | undefined;
  readonly storage: StorageProvider | undefined;
  readonly feedbackApi: TaskFeedbackClient | undefined;
  readonly modalState: { readonly isOpen: boolean; readonly task: Task | null; readonly openKey: number };
  readonly onCloseModal: () => void;
  readonly onModalSubmit: (input: CreateTaskInput, attachments?: readonly AddAttachmentFileInput[]) => Promise<void>;
  readonly onCloseViewTask: () => void;
  readonly onOpenEditModal: (task: Task) => void;
  readonly onRequestDelete: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => Promise<void>;
  readonly onUpdateTask: (id: string, patch: UpdateTaskInput) => Promise<Task>;
  readonly onApprove: (task: Task) => void;
  readonly onMoveToBacklog: (task: Task) => void;
  readonly mergeSource: Task | null;
  readonly onCloseMerge: () => void;
  readonly onConfirmMerge: (target: Task) => Promise<void>;
  readonly blockedChange: BlockedStatusChange | null;
  readonly onCloseBlocked: () => void;
  readonly deleteTarget: Task | null;
  readonly onCloseDelete: () => void;
  readonly onConfirmDelete: (id: string) => Promise<void>;
}

function ActiveTaskDetailModal(props: TasksViewDialogsProps) {
  const { viewTask, tasks, projects, agentRuns, umbrellaIndex, mentionIndex } = props;
  const viewTaskRun = viewTask && agentRuns ? agentRuns.find((r) => r.taskId === viewTask.id) : undefined;

  return (
    <TaskDetailModal
      task={viewTask}
      projects={projects}
      tasks={tasks}
      agentRun={viewTaskRun}
      agentRuns={agentRuns}
      activeSessions={props.activeSessions}
      isUmbrella={viewTask ? umbrellaIndex.isUmbrella(viewTask.id) : false}
      hierarchy={viewTask ? hierarchyLinks(viewTask, tasks, projects) : undefined}
      hierarchyMode={props.effectiveHierarchyMode}
      onClose={props.onCloseViewTask}
      onEdit={(t) => {
        props.onCloseViewTask();
        props.onOpenEditModal(t);
      }}
      onDelete={(t) => {
        props.onCloseViewTask();
        props.onRequestDelete(t);
      }}
      onComplete={props.onComplete}
      onArchive={(t) => {
        props.onCloseViewTask();
        void props.onStatusChange(t, "archived");
      }}
      onChecklistChange={(t, checklist) => props.onUpdateTask(t.id, { checklist })}
      onNeedsHumanResolve={(t) => {
        void props.onUpdateTask(t.id, { needsHuman: null });
      }}
      onApprove={props.onApprove}
      onNotificationLevelChange={(t, runNotificationLevel) => props.onUpdateTask(t.id, { runNotificationLevel })}
      onRoleChange={(t, roleId) => props.onUpdateTask(t.id, { roleId })}
      onMoveToBacklog={props.onMoveToBacklog}
      storage={props.storage}
      feedbackApi={props.feedbackApi}
      links={viewTask ? mentionIndex.linksFor(viewTask) : undefined}
      dependencies={viewTask ? dependencyLinks(viewTask, tasks, projects) : undefined}
    />
  );
}

export function TasksViewDialogs(props: TasksViewDialogsProps) {
  const modalTaskId = props.modalState.task ? props.modalState.task.id : "new";
  return (
    <>
      <ActiveTaskDetailModal {...props} />
      <TaskModal
        key={`${modalTaskId}-${String(props.modalState.openKey)}`}
        isOpen={props.modalState.isOpen}
        task={props.modalState.task}
        projects={props.projects}
        defaultProjectId={props.selectedProjectId}
        tasks={props.tasks}
        storage={props.storage}
        onClose={props.onCloseModal}
        onSubmit={props.onModalSubmit}
      />
      <FeedbackMergeDialog
        source={props.mergeSource}
        tasks={props.tasks}
        projects={props.projects}
        onClose={props.onCloseMerge}
        onConfirm={props.onConfirmMerge}
      />
      <BlockedTaskDialog change={props.blockedChange} onClose={props.onCloseBlocked} />
      <DeleteTaskDialog
        isOpen={Boolean(props.deleteTarget)}
        task={props.deleteTarget}
        onClose={props.onCloseDelete}
        onConfirm={props.onConfirmDelete}
      />
    </>
  );
}
