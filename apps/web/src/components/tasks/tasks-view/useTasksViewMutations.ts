import { useState } from "react";
import {
  blockedByFromError,
  type CreateTaskInput,
  type StorageProvider,
  type Task,
  type TaskStatus,
  type UpdateTaskInput,
} from "@bitig/core";
import type { TaskMove } from "../TaskBoard";
import type { BlockedStatusChange } from "../BlockedTaskDialog";
import type { AddAttachmentFileInput } from "../../../hooks/useAttachments";
import { dispatchRealtimeEvent } from "../../../hooks/useRealtime";
import type { StatusChangeChoice } from "../../../hooks/useTasks";

async function uploadStagedAttachments(
  storage: StorageProvider | undefined,
  taskId: string,
  attachments: readonly AddAttachmentFileInput[] | undefined,
): Promise<void> {
  if (!storage || !attachments || attachments.length === 0) return;
  for (const file of attachments) {
    const added = await storage.addAttachment({ ...file, taskId }, { actor: "you" });
    dispatchRealtimeEvent({ type: "attachment.created", attachment: added });
  }
}

function buildEditTaskPatch(input: CreateTaskInput): UpdateTaskInput {
  return {
    ...input,
    needsHuman: input.needsHuman ?? null,
    parentId: input.parentId ?? null,
    dependsOn: input.dependsOn ?? null,
    pendingApproval: undefined,
  };
}

export function useTaskModalState() {
  const [modalState, setModalState] = useState<{ isOpen: boolean; task: Task | null; openKey: number }>({
    isOpen: false,
    task: null,
    openKey: 0,
  });

  return {
    modalState,
    openTaskModal: (task: Task | null) => {
      setModalState((prev) => ({ isOpen: true, task, openKey: prev.openKey + 1 }));
    },
    closeTaskModal: () => {
      setModalState((prev) => ({ ...prev, isOpen: false, task: null }));
    },
  };
}

function createBoardMutationCallbacks(args: {
  readonly onUpdateTask: (id: string, patch: UpdateTaskInput, choice?: StatusChangeChoice) => Promise<Task>;
  readonly onCompleteTask: (id: string, choice?: StatusChangeChoice) => Promise<Task>;
  readonly confirmIfBlocked: (
    task: Task,
    status: TaskStatus,
    change: (choice: StatusChangeChoice) => Promise<Task>,
  ) => Promise<void>;
}) {
  return {
    handleApprove: (task: Task) => {
      void args.onUpdateTask(task.id, { pendingApproval: null, status: "todo" });
    },
    handleMoveToBacklog: (task: Task) => {
      void args.onUpdateTask(task.id, { pendingApproval: true, status: "todo" });
    },
    handleComplete: (task: Task) => {
      void args.confirmIfBlocked(task, "done", (c) => args.onCompleteTask(task.id, c));
    },
    handleStatusChange: (task: Task, status: TaskStatus) =>
      args.confirmIfBlocked(task, status, (c) => args.onUpdateTask(task.id, { status }, c)),
    handleMove: async (moves: readonly TaskMove[]) => {
      for (const { task, patch } of moves) {
        await args.confirmIfBlocked(task, patch.status ?? task.status, (c) =>
          args.onUpdateTask(task.id, patch, c),
        );
      }
    },
  };
}

export function useTasksViewMutations(args: {
  readonly editingTask: Task | null;
  readonly storage: StorageProvider | undefined;
  readonly onSaveTask: (input: CreateTaskInput) => Promise<Task>;
  readonly onUpdateTask: (id: string, patch: UpdateTaskInput, choice?: StatusChangeChoice) => Promise<Task>;
  readonly onCompleteTask: (id: string, choice?: StatusChangeChoice) => Promise<Task>;
}) {
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [blockedChange, setBlockedChange] = useState<BlockedStatusChange | null>(null);

  async function confirmIfBlocked(
    task: Task,
    status: TaskStatus,
    change: (choice: StatusChangeChoice) => Promise<Task>,
  ): Promise<void> {
    try {
      await change({});
    } catch (err: unknown) {
      const blockedBy = blockedByFromError(err);
      if (blockedBy === undefined) throw err;
      setBlockedChange({ task, status, blockedBy, override: () => change({ overrideBlocked: true }) });
    }
  }

  async function handleModalSubmit(input: CreateTaskInput, attachments?: readonly AddAttachmentFileInput[]) {
    if (args.editingTask) {
      const editing = args.editingTask;
      const patch = buildEditTaskPatch(input);
      await confirmIfBlocked(editing, input.status ?? editing.status, (c) =>
        args.onUpdateTask(editing.id, patch, c),
      );
      await uploadStagedAttachments(args.storage, editing.id, attachments);
      return;
    }
    const created = await args.onSaveTask(input);
    await uploadStagedAttachments(args.storage, created.id, attachments);
  }

  return {
    deleteTarget,
    setDeleteTarget,
    blockedChange,
    setBlockedChange,
    handleModalSubmit,
    ...createBoardMutationCallbacks({
      onUpdateTask: args.onUpdateTask,
      onCompleteTask: args.onCompleteTask,
      confirmIfBlocked,
    }),
  };
}
