import { useRef } from "react";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import {
  TaskDetailTextFields,
  TaskProjectAndTitleFields,
  TaskScheduleFields,
} from "./task-modal/TaskModalFields";
import { TaskModalHeader } from "./task-modal/TaskModalHeader";
import {
  TaskModalFooter,
  TaskRelationsAndAttachments,
} from "./task-modal/TaskModalRelationsSection";
import type { TaskModalProps } from "./task-modal/types";
import { useTaskModalForm } from "./task-modal/useTaskModalForm";

interface TaskModalFormBodyProps {
  readonly modal: TaskModalProps;
  readonly form: ReturnType<typeof useTaskModalForm>;
  readonly isEditing: boolean;
}

function TaskModalFormBody({ modal, form, isEditing }: TaskModalFormBodyProps) {
  return (
    <form onSubmit={(e) => void form.handleSubmit(e)} className="flex flex-col gap-4">
      <TaskProjectAndTitleFields
        values={form.values}
        projects={modal.projects}
        disabled={form.isSubmitting}
        onProjectChange={form.handleProjectChange}
        onChange={form.updateField}
      />
      <TaskScheduleFields
        values={form.values}
        disabled={form.isSubmitting}
        onChange={form.updateField}
      />
      <TaskDetailTextFields
        values={form.values}
        disabled={form.isSubmitting}
        onChange={form.updateField}
      />
      <TaskRelationsAndAttachments
        values={form.values}
        task={modal.task}
        projects={modal.projects}
        tasks={modal.tasks}
        storage={modal.storage}
        stagedAttachments={form.stagedAttachments}
        disabled={form.isSubmitting}
        onChange={form.updateField}
        onStagedAttachmentsChange={form.setStagedAttachments}
      />
      <TaskModalFooter
        isEditing={isEditing}
        isSubmitting={form.isSubmitting}
        hasProjects={modal.projects.length > 0}
        onClose={modal.onClose}
      />
    </form>
  );
}

export function TaskModal(props: TaskModalProps) {
  const { isOpen, onClose, task } = props;
  const form = useTaskModalForm(props);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, isOpen);

  if (!isOpen) return null;

  const isEditing = Boolean(task);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-modal-title"
      className="fixed inset-0 z-modal flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg outline-none"
      >
        <TaskModalHeader isEditing={isEditing} error={form.error} onClose={onClose} />
        <TaskModalFormBody modal={props} form={form} isEditing={isEditing} />
      </div>
    </div>
  );
}
