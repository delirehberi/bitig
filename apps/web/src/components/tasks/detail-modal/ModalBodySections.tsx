import type { ChecklistItem, Task } from "@bitig/core";
import { isFeedbackTask } from "../../../domain/feedback-tasks";
import { Markdown } from "../../Markdown";
import { ChecklistProgressBadge, ChecklistView, CurrentChecklistStep } from "../Checklist";
import { LinkedTasks, TaskDependencies, TaskHierarchy } from "../LinkedTasks";
import { TaskAttachments } from "../TaskAttachments";
import { TaskHandoffs } from "../TaskHandoffs";
import { TaskCheckpoint } from "../TaskCheckpoint";
import { TaskFeedbackPanel } from "../TaskFeedbackPanel";
import type { TaskDetailModalProps } from "./types";

interface ModalDescriptionAndChecklistProps {
  readonly task: Task;
  readonly checklist: ChecklistItem[] | undefined;
  readonly canToggleChecklist: boolean;
  readonly onToggleChecklist: (next: ChecklistItem[]) => void;
}

export function ModalDescriptionAndChecklist({
  task,
  checklist,
  canToggleChecklist,
  onToggleChecklist,
}: ModalDescriptionAndChecklistProps) {
  const showChecklist = Boolean(checklist && checklist.length > 0) || canToggleChecklist;

  return (
    <>
      <div className="mb-5">
        {task.description ? (
          <Markdown content={task.description} />
        ) : (
          <p className="m-0 text-sm text-ink-3">No description</p>
        )}
      </div>

      {showChecklist && (
        <section aria-labelledby="task-detail-checklist" className="mb-5">
          <h3
            id="task-detail-checklist"
            className="m-0 mb-2 flex items-center gap-2 text-2xs font-semibold uppercase tracking-wider text-ink-3"
          >
            Subtasks <ChecklistProgressBadge checklist={checklist} />
          </h3>
          <CurrentChecklistStep checklist={checklist} />
          <ChecklistView
            checklist={checklist}
            task={task}
            onToggle={canToggleChecklist ? onToggleChecklist : undefined}
          />
        </section>
      )}
    </>
  );
}

interface ModalStorageAndRelationPanelsProps {
  readonly task: Task;
  readonly modal: TaskDetailModalProps;
}

export function ModalStorageAndRelationPanels({ task, modal }: ModalStorageAndRelationPanelsProps) {
  const { feedbackApi, storage, hierarchy, tasks, agentRuns, activeSessions, now, onApprove, dependencies, links } =
    modal;

  return (
    <>
      {feedbackApi && isFeedbackTask(task) && (
        <TaskFeedbackPanel key={`feedback-${task.id}`} task={task} feedbackApi={feedbackApi} />
      )}
      {storage && <TaskHandoffs key={`handoffs-${task.id}`} taskId={task.id} />}
      {storage && <TaskAttachments key={`attachments-${task.id}`} storage={storage} taskId={task.id} />}

      {/* Prefixed: sibling keys must be unique, and TaskComments already uses the bare task ID (#BIT-120). */}
      {storage && <TaskCheckpoint key={`checkpoint-${task.id}`} storage={storage} taskId={task.id} />}

      {hierarchy && (
        <TaskHierarchy
          hierarchy={hierarchy}
          tasks={tasks}
          agentRuns={agentRuns}
          activeSessions={activeSessions}
          now={now}
          onApprove={onApprove}
        />
      )}
      {dependencies && <TaskDependencies dependencies={dependencies} />}
      {links && <LinkedTasks links={links} />}
    </>
  );
}
