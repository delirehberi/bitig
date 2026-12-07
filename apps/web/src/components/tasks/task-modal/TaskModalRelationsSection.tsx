import type { Project, StorageProvider, Task } from "@bitig/core";
import { ChecklistEditor } from "../Checklist";
import { DependsOnPicker } from "../DependsOnPicker";
import { ParentTaskPicker } from "../ParentTaskPicker";
import {
  StagedTaskAttachments,
  TaskAttachments,
  type StagedAttachmentItem,
} from "../TaskAttachments";
import type { UpdateTaskModalField } from "./TaskModalFields";
import type { TaskModalFormValues } from "./types";

interface HierarchyPickerSharedProps {
  readonly values: TaskModalFormValues;
  readonly projects: Project[];
  readonly tasks: readonly Task[];
  readonly excludeId: string | undefined;
  readonly disabled: boolean;
  readonly onChange: UpdateTaskModalField;
}

function ParentTaskFieldset({
  values,
  projects,
  tasks,
  excludeId,
  disabled,
  onChange,
}: HierarchyPickerSharedProps) {
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className="mb-1 block text-xs font-semibold text-ink-2">
        Parent task{" "}
        <span className="font-normal text-ink-3">
          (optional same-project umbrella or parent container)
        </span>
      </legend>
      <ParentTaskPicker
        value={values.parentId}
        onChange={(next) => {
          onChange("parentId", next);
        }}
        projectId={values.projectId}
        tasks={tasks}
        projects={projects}
        excludeId={excludeId}
        disabled={disabled}
      />
    </fieldset>
  );
}

function DependsOnFieldset({
  values,
  projects,
  tasks,
  excludeId,
  disabled,
  onChange,
}: HierarchyPickerSharedProps) {
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className="mb-1 block text-xs font-semibold text-ink-2">
        Depends on{" "}
        <span className="font-normal text-ink-3">
          (it cannot be started or completed until these are done)
        </span>
      </legend>
      <DependsOnPicker
        value={values.dependsOn}
        onChange={(next) => {
          onChange("dependsOn", next);
        }}
        tasks={tasks}
        projects={projects}
        excludeId={excludeId}
        disabled={disabled}
      />
    </fieldset>
  );
}

interface TaskRelationsAndAttachmentsProps {
  readonly values: TaskModalFormValues;
  readonly task: Task | null | undefined;
  readonly projects: Project[];
  readonly tasks: readonly Task[] | undefined;
  readonly storage: StorageProvider | undefined;
  readonly stagedAttachments: StagedAttachmentItem[];
  readonly disabled: boolean;
  readonly onChange: UpdateTaskModalField;
  readonly onStagedAttachmentsChange: (items: StagedAttachmentItem[]) => void;
}

function ModalAttachmentsSection({ props }: { readonly props: TaskRelationsAndAttachmentsProps }) {
  if (props.task && props.storage) {
    return (
      <TaskAttachments
        key={`modal-attachments-${props.task.id}`}
        storage={props.storage}
        taskId={props.task.id}
      />
    );
  }
  return (
    <StagedTaskAttachments
      items={props.stagedAttachments}
      onChange={props.onStagedAttachmentsChange}
      disabled={props.disabled}
    />
  );
}

export function TaskRelationsAndAttachments(props: TaskRelationsAndAttachmentsProps) {
  const { values, task, projects, tasks, disabled, onChange } = props;
  const excludeId = task ? task.id : undefined;

  return (
    <>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1 block text-xs font-semibold text-ink-2">Subtasks</legend>
        <ChecklistEditor
          items={values.checklist}
          onChange={(next) => {
            onChange("checklist", next);
          }}
          disabled={disabled}
        />
      </fieldset>

      {tasks && (
        <>
          <ParentTaskFieldset
            values={values}
            projects={projects}
            tasks={tasks}
            excludeId={excludeId}
            disabled={disabled}
            onChange={onChange}
          />
          <DependsOnFieldset
            values={values}
            projects={projects}
            tasks={tasks}
            excludeId={excludeId}
            disabled={disabled}
            onChange={onChange}
          />
        </>
      )}

      <ModalAttachmentsSection props={props} />
    </>
  );
}

interface TaskModalFooterProps {
  readonly isEditing: boolean;
  readonly isSubmitting: boolean;
  readonly hasProjects: boolean;
  readonly onClose: () => void;
}

export function TaskModalFooter({
  isEditing,
  isSubmitting,
  hasProjects,
  onClose,
}: TaskModalFooterProps) {
  const submitLabel = isSubmitting ? "Saving\u2026" : isEditing ? "Save Changes" : "Create Task";
  return (
    <div className="mt-2 flex items-center justify-end gap-2">
      <button
        type="button"
        onClick={onClose}
        disabled={isSubmitting}
        className="rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={isSubmitting || !hasProjects}
        className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submitLabel}
      </button>
    </div>
  );
}
