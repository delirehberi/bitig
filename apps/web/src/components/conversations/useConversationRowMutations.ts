import { useState } from "react";
import type { ProjectT3Thread, UpdateProjectT3ThreadInput } from "@bitig/core";
import { errorMessage, type ConversationRow } from "./conversation-model";

export interface ConversationRowMutations {
  readonly editingId: string | null;
  readonly editingDraft: string;
  readonly busyId: string | null;
  readonly actionError: string | null;
  readonly setEditingDraft: (value: string) => void;
  readonly cancelRename: () => void;
  readonly startRename: (thread: ProjectT3Thread) => void;
  readonly submitRename: (row: ConversationRow) => Promise<void>;
  readonly togglePin: (row: ConversationRow) => Promise<boolean>;
  readonly toggleArchive: (row: ConversationRow) => Promise<void>;
}

async function executeRowPatch(options: {
  readonly row: ConversationRow;
  readonly patch: UpdateProjectT3ThreadInput;
  readonly fallback: string;
  readonly onUpdateThread: (row: ConversationRow, patch: UpdateProjectT3ThreadInput) => Promise<ProjectT3Thread>;
  readonly setBusyId: (id: string | null) => void;
  readonly setActionError: (msg: string | null) => void;
}): Promise<boolean> {
  options.setBusyId(options.row.thread.id);
  options.setActionError(null);
  try {
    await options.onUpdateThread(options.row, options.patch);
    return true;
  } catch (err: unknown) {
    options.setActionError(errorMessage(err, options.fallback));
    return false;
  } finally {
    options.setBusyId(null);
  }
}

export function useConversationRowMutations(
  onUpdateThread: (row: ConversationRow, patch: UpdateProjectT3ThreadInput) => Promise<ProjectT3Thread>,
): ConversationRowMutations {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const cancelRename = () => {
    setEditingId(null);
    setEditingDraft("");
  };
  const runPatch = (row: ConversationRow, patch: UpdateProjectT3ThreadInput, fallback: string) =>
    executeRowPatch({ row, patch, fallback, onUpdateThread, setBusyId, setActionError });

  return {
    editingId,
    editingDraft,
    busyId,
    actionError,
    setEditingDraft,
    cancelRename,
    startRename: (thread) => {
      setActionError(null);
      setEditingId(thread.id);
      setEditingDraft(thread.title);
    },
    submitRename: async (row) => {
      const nextTitle = editingDraft.trim();
      if (!nextTitle) return;
      if (
        nextTitle === row.thread.title ||
        (await runPatch(row, { title: nextTitle }, "Could not rename conversation."))
      ) {
        cancelRename();
      }
    },
    togglePin: (row) => runPatch(row, { pinned: !row.thread.pinnedAt }, "Could not update conversation pin."),
    toggleArchive: async (row) => {
      if (
        (await runPatch(row, { archived: !row.thread.archivedAt }, "Could not archive conversation.")) &&
        editingId === row.thread.id
      ) {
        cancelRename();
      }
    },
  };
}
