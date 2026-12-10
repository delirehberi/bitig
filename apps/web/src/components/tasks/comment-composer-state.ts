import { useState } from "react";
import {
  appendAttachmentsToCommentBody,
  canSwitchT3Model,
  T3_PERMISSION_SEND_WARNING,
  type Comment,
  type StorageProvider,
  type T3ModelSelection,
} from "@bitig/core";
import type { TaskCommentsT3Context } from "./t3-run-state";
import { sendTaskT3Reply, useStagedCommentAttachments } from "./comment-attachments";

function deriveCommentT3State(
  t3: TaskCommentsT3Context | undefined,
  modelSelection: T3ModelSelection | null,
  freshSession: boolean,
) {
  if (!t3 || t3.run.state === "offline") {
    return {
      hasReachableT3Run: false,
      showModelPicker: false,
      canSwitch: false,
      switchSelection: null,
      startFreshSession: false,
    };
  }
  const showModelPicker = t3.capabilities.length > 0;
  const canSwitch = canSwitchT3Model(t3.run.state);
  return {
    hasReachableT3Run: true,
    showModelPicker,
    canSwitch,
    switchSelection: showModelPicker && canSwitch ? modelSelection : null,
    startFreshSession: canSwitch && freshSession,
  };
}

type CommentT3State = ReturnType<typeof deriveCommentT3State>;

async function deliverCommentOrT3Reply(args: {
  readonly taskId: string;
  readonly body: string;
  readonly t3State: CommentT3State;
  readonly addComment: (body: string) => Promise<Comment>;
  readonly resetT3Toggles: () => void;
}): Promise<void> {
  if (args.t3State.switchSelection || args.t3State.startFreshSession) {
    await sendTaskT3Reply(args.taskId, args.body, {
      ...(args.t3State.switchSelection ? { selection: args.t3State.switchSelection } : {}),
      ...(args.t3State.startFreshSession ? { freshSession: true } : {}),
    });
    args.resetT3Toggles();
    return;
  }
  await args.addComment(args.body);
}

export interface CommentComposerOptions {
  readonly storage: StorageProvider;
  readonly taskId: string;
  readonly onResolve: (() => void) | undefined;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly addComment: (body: string) => Promise<Comment>;
  readonly setSaveError: (err: string | null) => void;
}

/** State and submit logic behind the task comment composer; the view only renders it. */
export function useCommentComposerState({
  storage,
  taskId,
  onResolve,
  t3,
  addComment,
  setSaveError,
}: CommentComposerOptions) {
  const [draft, setDraft] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [modelSelection, setModelSelection] = useState<T3ModelSelection | null>(null);
  const [freshSession, setFreshSession] = useState(false);
  const staging = useStagedCommentAttachments(taskId, storage, setSaveError);

  const t3State = deriveCommentT3State(t3, modelSelection, freshSession);
  const isBusy = isSaving || staging.isStaging;
  const canSubmit = (draft.trim() !== "" || staging.stagedAttachments.length > 0) && !isBusy;
  const hasPermissionRequest = t3?.run.state === "waiting_for_approval" && t3.hasPermissionRequest === true;

  const submit = async (resolveNeedsHuman = false) => {
    if (!canSubmit) return;
    if (hasPermissionRequest && !window.confirm(T3_PERMISSION_SEND_WARNING)) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const body = appendAttachmentsToCommentBody(draft, await staging.uploadStagedAttachments());
      await deliverCommentOrT3Reply({
        taskId,
        body,
        t3State,
        addComment,
        resetT3Toggles: () => {
          setModelSelection(null);
          setFreshSession(false);
        },
      });
      setDraft("");
      staging.clearStagedAttachments();
      if (resolveNeedsHuman && onResolve) onResolve();
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Failed to add comment");
    } finally {
      setIsSaving(false);
    }
  };

  return { draft, setDraft, isSaving, isBusy, canSubmit, t3State, setModelSelection, setFreshSession, staging, submit };
}
