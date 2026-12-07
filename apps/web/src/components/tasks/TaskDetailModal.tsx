import { useRef } from "react";
import { getTaskTiming, type Task } from "@bitig/core";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { TaskComments } from "./TaskComments";
import {
  ModalActionFooter,
  ModalActivitySection,
} from "./detail-modal/ModalActivityAndFooter";
import {
  ModalDescriptionAndChecklist,
  ModalStorageAndRelationPanels,
} from "./detail-modal/ModalBodySections";
import { ModalHeader } from "./detail-modal/ModalHeader";
import { ModalMetadataList } from "./detail-modal/ModalMetadataList";
import {
  ModalRunAndUmbrellaSection,
  ModalStatusNotes,
} from "./detail-modal/ModalNotesAndRunSection";
import { computeHasCandidateChildren, getTaskSpentMs } from "./detail-modal/helpers";
import type { TaskDetailModalProps, TaskT3ModalContext } from "./detail-modal/types";
import {
  useEscapeToClose,
  useTaskDetailModalState,
} from "./detail-modal/useTaskDetailModalState";

interface ModalCommentsSectionProps {
  readonly task: Task;
  readonly modal: TaskDetailModalProps;
  readonly t3Context: TaskT3ModalContext | null;
}

function ModalCommentsSection({ task, modal, t3Context }: ModalCommentsSectionProps) {
  const { storage, onNeedsHumanResolve } = modal;
  if (!storage) return null;

  const activeT3 = t3Context?.taskId === task.id ? t3Context : undefined;
  const handleResolve =
    task.needsHuman !== undefined && onNeedsHumanResolve
      ? () => {
          onNeedsHumanResolve(task);
        }
      : undefined;

  return (
    /* Keyed so a draft never carries over to another task. */
    <TaskComments
      key={task.id}
      storage={storage}
      taskId={task.id}
      t3={activeT3}
      onResolve={handleResolve}
    />
  );
}

interface ModalDialogContentProps {
  readonly task: Task;
  readonly modal: TaskDetailModalProps;
  readonly state: ReturnType<typeof useTaskDetailModalState>;
}

function deriveModalView(
  task: Task,
  modal: TaskDetailModalProps,
  t3Context: TaskT3ModalContext | null,
) {
  const project = modal.projects.find((p) => p.id === task.projectId);
  const isDone = task.status === "done" || task.status === "archived";
  const timing = getTaskTiming(task);
  const spentMs = getTaskSpentMs(task, timing);
  const hasCandidateChildren = computeHasCandidateChildren({
    task,
    isUmbrella: modal.isUmbrella,
    hierarchy: modal.hierarchy,
    hierarchyMode: modal.hierarchyMode,
    dependencies: modal.dependencies,
    links: modal.links,
    t3Context,
    agentRun: modal.agentRun,
  });
  return { project, isDone, timing, spentMs, hasCandidateChildren };
}

function ModalRunSectionIfStored({
  task,
  project,
  hasCandidateChildren,
  modal,
  onT3ContextChange,
}: {
  readonly task: Task;
  readonly project: TaskDetailModalProps["projects"][number] | undefined;
  readonly hasCandidateChildren: boolean;
  readonly modal: TaskDetailModalProps;
  readonly onT3ContextChange: ReturnType<typeof useTaskDetailModalState>["handleT3ContextChange"];
}) {
  if (!modal.storage) return null;
  return (
    <ModalRunAndUmbrellaSection
      task={task}
      project={project}
      projects={modal.projects}
      storage={modal.storage}
      agentRun={modal.agentRun}
      dependencies={modal.dependencies}
      isUmbrella={modal.isUmbrella}
      hasCandidateChildren={hasCandidateChildren}
      onT3ContextChange={onT3ContextChange}
      onNotificationLevelChange={modal.onNotificationLevelChange}
    />
  );
}

function ModalDialogContent({ task, modal, state }: ModalDialogContentProps) {
  const { project, isDone, timing, spentMs, hasCandidateChildren } = deriveModalView(
    task,
    modal,
    state.t3Context,
  );

  return (
    <>
      <ModalHeader
        task={task}
        project={project}
        projects={modal.projects}
        isDone={isDone}
        spentMs={spentMs}
        onClose={modal.onClose}
        onNotificationLevelChange={modal.onNotificationLevelChange}
      />
      <ModalStatusNotes
        task={task}
        onApprove={modal.onApprove}
        onDelete={modal.onDelete}
        onNeedsHumanResolve={modal.onNeedsHumanResolve}
      />
      <ModalRunSectionIfStored
        task={task}
        project={project}
        hasCandidateChildren={hasCandidateChildren}
        modal={modal}
        onT3ContextChange={state.handleT3ContextChange}
      />
      <ModalDescriptionAndChecklist
        task={task}
        checklist={state.resolveChecklist(task)}
        canToggleChecklist={Boolean(modal.onChecklistChange)}
        onToggleChecklist={(next) => {
          state.toggleChecklist(task, next);
        }}
      />
      <ModalStorageAndRelationPanels task={task} modal={modal} />
      <ModalMetadataList task={task} timing={timing} spentMs={spentMs} />
      <ModalActivitySection activity={task.activity} />
      <ModalCommentsSection task={task} modal={modal} t3Context={state.t3Context} />
      <ModalActionFooter task={task} isDone={isDone} modal={modal} />
    </>
  );
}

export function TaskDetailModal(props: TaskDetailModalProps) {
  const { task, onClose, onChecklistChange } = props;
  const isOpen = task !== null;
  const panelRef = useRef<HTMLDivElement>(null);
  const state = useTaskDetailModalState(onChecklistChange);
  useFocusTrap(panelRef, isOpen);
  useEscapeToClose(isOpen, onClose);

  if (!task) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-detail-title"
      className="fixed inset-0 z-modal flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg outline-none"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <ModalDialogContent task={task} modal={props} state={state} />
      </div>
    </div>
  );
}
