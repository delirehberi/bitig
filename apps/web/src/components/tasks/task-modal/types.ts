import type {
  ChecklistItem,
  CreateTaskInput,
  Project,
  StorageProvider,
  Task,
  TaskPriority,
  TaskStatus,
} from "@bitig/core";
import type { AddAttachmentFileInput } from "../../../hooks/useAttachments";

export interface TaskModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (
    input: CreateTaskInput,
    attachments?: readonly AddAttachmentFileInput[],
  ) => Promise<void>;
  readonly task?: Task | null | undefined;
  readonly projects: Project[];
  readonly defaultProjectId?: string | undefined;
  /** The tasks the parent and dependency pickers offer; omit to hide them. */
  readonly tasks?: readonly Task[] | undefined;
  /** Loads and saves existing attachments when editing a task. */
  readonly storage?: StorageProvider | undefined;
}

export interface TaskModalFormValues {
  readonly projectId: string;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority | "";
  readonly dueDate: string;
  readonly labelsInput: string;
  readonly needsHuman: string;
  readonly checklist: ChecklistItem[];
  readonly parentId: string;
  readonly dependsOn: string[];
}
