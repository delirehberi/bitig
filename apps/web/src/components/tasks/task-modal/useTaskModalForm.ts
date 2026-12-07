import { useState, type SyntheticEvent } from "react";
import type { AddAttachmentFileInput } from "../../../hooks/useAttachments";
import type { StagedAttachmentItem } from "../TaskAttachments";
import {
  buildCreateTaskPayload,
  getInitialFormValues,
  shouldResetParentForProject,
  validateTaskForm,
} from "./form-helpers";
import type { TaskModalFormValues, TaskModalProps } from "./types";

interface SubmitTaskArgs {
  readonly values: TaskModalFormValues;
  readonly stagedAttachments: readonly StagedAttachmentItem[];
  readonly modal: TaskModalProps;
  readonly setError: (msg: string | null) => void;
  readonly setIsSubmitting: (next: boolean) => void;
}

async function runTaskSubmit({
  values,
  stagedAttachments,
  modal,
  setError,
  setIsSubmitting,
}: SubmitTaskArgs) {
  const validationError = validateTaskForm(values);
  if (validationError) {
    setError(validationError);
    return;
  }

  setIsSubmitting(true);
  setError(null);

  const isPublic = modal.task ? modal.task.isPublic : false;
  const payload = buildCreateTaskPayload(values, isPublic, Boolean(modal.task));
  const attachments: AddAttachmentFileInput[] = stagedAttachments.map(
    ({ name, mimeType, data }) => ({ name, mimeType, data }),
  );

  try {
    await (attachments.length > 0
      ? modal.onSubmit(payload, attachments)
      : modal.onSubmit(payload));
    modal.onClose();
  } catch (err: unknown) {
    setError(err instanceof Error ? err.message : "Failed to save task");
  } finally {
    setIsSubmitting(false);
  }
}

export function useTaskModalForm(modal: TaskModalProps) {
  const [values, setValues] = useState<TaskModalFormValues>(() =>
    getInitialFormValues(modal.task, modal.defaultProjectId, modal.projects),
  );
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachmentItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function updateField<K extends keyof TaskModalFormValues>(
    field: K,
    value: TaskModalFormValues[K],
  ) {
    setValues((prev) => ({ ...prev, [field]: value }));
  }

  function handleProjectChange(nextProjectId: string) {
    setValues((prev) => ({
      ...prev,
      projectId: nextProjectId,
      parentId: shouldResetParentForProject(prev.parentId, nextProjectId, modal.tasks)
        ? ""
        : prev.parentId,
    }));
  }

  async function handleSubmit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    await runTaskSubmit({ values, stagedAttachments, modal, setError, setIsSubmitting });
  }

  return {
    values,
    stagedAttachments,
    setStagedAttachments,
    error,
    isSubmitting,
    updateField,
    handleProjectChange,
    handleSubmit,
  };
}
