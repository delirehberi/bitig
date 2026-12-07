import { useState } from "react";
import { appendAttachmentsToCommentBody, type Comment, type StorageProvider, type T3ModelSelection } from "@bitig/core";
import { useRunControl } from "../../hooks/useRunControl";
import { agentNameForT3, type TaskCommentsT3Context } from "./t3-run-state";
import { sendTaskT3Reply, useStagedCommentAttachments } from "./comment-attachments";
import { deriveComposerT3Flags, type ComposerFlags } from "./composer-flags";
import type { TaskComposerViewProps } from "./TaskComposerView";

export interface TaskComposerProps {
  readonly taskId: string;
  readonly addComment: (body: string) => Promise<Comment>;
  readonly storage?: StorageProvider | undefined;
  readonly t3?: TaskCommentsT3Context | undefined;
  readonly needsHuman?: boolean | undefined;
  readonly onResolve?: (() => void) | undefined;
  readonly onAttachClick?: (() => void) | undefined;
  readonly agentName?: string | undefined;
}

async function deliverComposerPayload(args: {
  readonly taskId: string;
  readonly body: string;
  readonly flags: ComposerFlags;
  readonly needsHuman: boolean;
  readonly onResolve: (() => void) | undefined;
  readonly addComment: (body: string) => Promise<Comment>;
  readonly steerRun: (text: string) => Promise<void>;
  readonly resetT3Toggles: () => void;
}): Promise<void> {
  if (args.flags.willSteer) {
    await args.steerRun(args.body);
    return;
  }
  if (!args.flags.willReplyToAgent) {
    await args.addComment(args.body);
    return;
  }
  await sendTaskT3Reply(args.taskId, args.body, {
    ...(args.flags.switchSelection ? { selection: args.flags.switchSelection } : {}),
    ...(args.flags.startFreshSession ? { freshSession: true } : {}),
  });
  args.resetT3Toggles();
  if (args.needsHuman && args.onResolve) args.onResolve();
}

interface ComposerSubmitOptions {
  readonly taskId: string;
  readonly draft: string;
  readonly canSubmit: boolean;
  readonly flags: ComposerFlags;
  readonly needsHuman: boolean;
  readonly onResolve: (() => void) | undefined;
  readonly addComment: (body: string) => Promise<Comment>;
  readonly steerRun: (text: string) => Promise<void>;
  readonly uploadStagedAttachments: ReturnType<typeof useStagedCommentAttachments>["uploadStagedAttachments"];
  readonly clearStagedAttachments: () => void;
  readonly resetT3Toggles: () => void;
  readonly setDraft: (value: string) => void;
  readonly setIsSaving: (value: boolean) => void;
  readonly setSaveError: (value: string | null) => void;
}

function createComposerSubmit(options: ComposerSubmitOptions): () => Promise<void> {
  return async () => {
    if (!options.canSubmit) return;
    options.setIsSaving(true);
    options.setSaveError(null);
    try {
      const body = appendAttachmentsToCommentBody(options.draft, await options.uploadStagedAttachments());
      await deliverComposerPayload({
        taskId: options.taskId,
        body,
        flags: options.flags,
        needsHuman: options.needsHuman,
        onResolve: options.onResolve,
        addComment: options.addComment,
        steerRun: options.steerRun,
        resetT3Toggles: options.resetT3Toggles,
      });
      options.setDraft("");
      options.clearStagedAttachments();
    } catch (err: unknown) {
      options.setSaveError(err instanceof Error ? err.message : "Failed to add comment");
    } finally {
      options.setIsSaving(false);
    }
  };
}

/** Owns the composer's draft, T3 toggles, and submit flow; the view stays presentational. */
export function useTaskComposerController(props: TaskComposerProps): TaskComposerViewProps {
  const { taskId, t3, addComment, onResolve, onAttachClick, storage, needsHuman = false } = props;
  const [draft, setDraft] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [modelSelection, setModelSelection] = useState<T3ModelSelection | null>(null);
  const [freshSession, setFreshSession] = useState(false);
  const [steer, setSteer] = useState(false);
  const { control } = useRunControl(taskId, t3?.run);
  const attachments = useStagedCommentAttachments(taskId, storage, setSaveError);

  const flags = deriveComposerT3Flags({ t3, needsHuman, modelSelection, freshSession, steer });
  const isBusy = isSaving || attachments.isStaging;
  const canSubmit = (draft.trim() !== "" || attachments.stagedAttachments.length > 0) && !isBusy;
  const submit = createComposerSubmit({
    taskId,
    draft,
    canSubmit,
    flags,
    needsHuman,
    onResolve,
    addComment,
    steerRun: (text) => control({ action: "steer", text }),
    uploadStagedAttachments: attachments.uploadStagedAttachments,
    clearStagedAttachments: attachments.clearStagedAttachments,
    resetT3Toggles: () => {
      setModelSelection(null);
      setFreshSession(false);
    },
    setDraft,
    setIsSaving,
    setSaveError,
  });

  return {
    taskId,
    t3,
    flags,
    resolvedAgentName: props.agentName ?? agentNameForT3(t3),
    needsHuman,
    onResolve,
    onAttachClick,
    draft,
    setDraft,
    isBusy,
    isSaving,
    canSubmit,
    saveError,
    attachments,
    setModelSelection,
    setFreshSession,
    setSteer,
    onSubmit: () => {
      void submit();
    },
  };
}
