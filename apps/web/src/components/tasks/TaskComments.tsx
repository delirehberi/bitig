import { useState, type DragEvent } from "react";
import { MessageSquare } from "lucide-react";
import {
  appendAttachmentsToCommentBody,
  canSwitchT3Model,
  type Comment,
  type StorageProvider,
  type T3ModelSelection,
} from "@bitig/core";
import { useComments } from "../../hooks/useComments";
import type { TaskCommentsT3Context } from "./t3-run-state";
import { sendTaskT3Reply, useStagedCommentAttachments } from "./comment-attachments";
import { CommentDraftAndFileFields, StagedCommentAttachmentList } from "./StagedCommentAttachmentList";
import { TaskComposer } from "./TaskComposer";
import {
  COMMENT_ICON_SIZE,
  CommentFormFooter,
  CommentT3OptionsPanel,
  CommentsListView,
} from "./TaskCommentsParts";

export { TaskComposer };
export type { TaskCommentsT3Context };

interface TaskCommentsProps {
  readonly storage: StorageProvider;
  readonly taskId: string;
  readonly onResolve?: (() => void) | undefined;
  readonly t3?: TaskCommentsT3Context | undefined;
}

type CommentT3State = ReturnType<typeof deriveCommentT3State>;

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

function handleCommentDrop(
  e: DragEvent<HTMLFormElement>,
  setIsDragging: (v: boolean) => void,
  stageFiles: (files: FileList) => Promise<void>,
) {
  e.preventDefault();
  setIsDragging(false);
  if (e.dataTransfer.files.length > 0) void stageFiles(e.dataTransfer.files);
}

function TaskCommentsComposer({ storage, taskId, onResolve, t3, addComment, saveError, setSaveError }: {
  readonly storage: StorageProvider;
  readonly taskId: string;
  readonly onResolve: (() => void) | undefined;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly addComment: (body: string) => Promise<Comment>;
  readonly saveError: string | null;
  readonly setSaveError: (err: string | null) => void;
}) {
  const [draft, setDraft] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [modelSelection, setModelSelection] = useState<T3ModelSelection | null>(null);
  const [freshSession, setFreshSession] = useState(false);
  const {
    stagedAttachments,
    isDragging,
    setIsDragging,
    isStaging,
    fileInputRef,
    stageFiles,
    removeStagedAttachment,
    clearStagedAttachments,
    uploadStagedAttachments,
  } = useStagedCommentAttachments(taskId, storage, setSaveError);

  const t3State = deriveCommentT3State(t3, modelSelection, freshSession);
  const isBusy = isSaving || isStaging;
  const canSubmit = (draft.trim() !== "" || stagedAttachments.length > 0) && !isBusy;

  const submit = async (resolveNeedsHuman = false) => {
    if (!canSubmit) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const body = appendAttachmentsToCommentBody(draft, await uploadStagedAttachments());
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
      clearStagedAttachments();
      if (resolveNeedsHuman && onResolve) onResolve();
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Failed to add comment");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <TaskCommentsFormView
      taskId={taskId}
      t3={t3}
      t3State={t3State}
      draft={draft}
      setDraft={setDraft}
      isDragging={isDragging}
      setIsDragging={setIsDragging}
      isBusy={isBusy}
      isSaving={isSaving}
      canSubmit={canSubmit}
      saveError={saveError}
      stagedAttachments={stagedAttachments}
      fileInputRef={fileInputRef}
      stageFiles={stageFiles}
      removeStagedAttachment={removeStagedAttachment}
      setModelSelection={setModelSelection}
      setFreshSession={setFreshSession}
      onSubmit={() => {
        void submit();
      }}
      onResolveSubmit={
        onResolve
          ? () => {
              void submit(true);
            }
          : undefined
      }
    />
  );
}

function TaskCommentsFormView({
  taskId,
  t3,
  t3State,
  draft,
  setDraft,
  isDragging,
  setIsDragging,
  isBusy,
  isSaving,
  canSubmit,
  saveError,
  stagedAttachments,
  fileInputRef,
  stageFiles,
  removeStagedAttachment,
  setModelSelection,
  setFreshSession,
  onSubmit,
  onResolveSubmit,
}: {
  readonly taskId: string;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly t3State: CommentT3State;
  readonly draft: string;
  readonly setDraft: (v: string) => void;
  readonly isDragging: boolean;
  readonly setIsDragging: (v: boolean) => void;
  readonly isBusy: boolean;
  readonly isSaving: boolean;
  readonly canSubmit: boolean;
  readonly saveError: string | null;
  readonly stagedAttachments: ReturnType<typeof useStagedCommentAttachments>["stagedAttachments"];
  readonly fileInputRef: ReturnType<typeof useStagedCommentAttachments>["fileInputRef"];
  readonly stageFiles: ReturnType<typeof useStagedCommentAttachments>["stageFiles"];
  readonly removeStagedAttachment: (id: string) => void;
  readonly setModelSelection: (s: T3ModelSelection | null) => void;
  readonly setFreshSession: (v: boolean) => void;
  readonly onSubmit: () => void;
  readonly onResolveSubmit: (() => void) | undefined;
}) {
  const dragClass = isDragging
    ? "rounded-md border border-dashed border-accent bg-accent-soft/20 p-1.5 transition-colors"
    : "";

  return (
    <form
      data-comment-composer="true"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => {
        setIsDragging(false);
      }}
      onDrop={(e) => {
        handleCommentDrop(e, setIsDragging, stageFiles);
      }}
      className={dragClass}
    >
      <CommentDraftAndFileFields
        inputId={`comment-draft-${taskId}`}
        labelText="Add a comment"
        draft={draft}
        placeholder={"Add a comment or answer a question\u2026"}
        textareaClassName="w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        fileInputRef={fileInputRef}
        onDraftChange={setDraft}
        onStageFiles={(files) => {
          void stageFiles(files);
        }}
        onSubmitShortcut={onSubmit}
      />
      <StagedCommentAttachmentList
        items={stagedAttachments}
        disabled={isBusy}
        onRemove={removeStagedAttachment}
        className="mt-2"
      />
      {t3State.hasReachableT3Run && t3 && (
        <CommentT3OptionsPanel
          taskId={taskId}
          t3={t3}
          showModelPicker={t3State.showModelPicker}
          canSwitch={t3State.canSwitch}
          switchSelection={t3State.switchSelection}
          onSelectModel={setModelSelection}
          startFreshSession={t3State.startFreshSession}
          onToggleFreshSession={setFreshSession}
          isSaving={isSaving}
        />
      )}
      {saveError && (
        <p role="alert" className="m-0 mt-1 text-xs text-danger">
          {saveError}
        </p>
      )}
      <CommentFormFooter
        isBusy={isBusy}
        isSaving={isSaving}
        canSubmit={canSubmit}
        onAttach={() => {
          fileInputRef.current?.click();
        }}
        onResolveSubmit={onResolveSubmit}
      />
    </form>
  );
}

export function TaskComments({ storage, taskId, onResolve, t3 }: TaskCommentsProps) {
  const { comments, isLoading, error, addComment, deleteComment } = useComments(storage, taskId);
  const [saveError, setSaveError] = useState<string | null>(null);
  const countSuffix = comments.length > 0 ? ` (${String(comments.length)})` : "";

  async function removeComment(id: string) {
    setSaveError(null);
    try {
      await deleteComment(id);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Failed to delete comment");
    }
  }

  return (
    <section aria-labelledby="task-detail-comments" className="mb-5">
      <h3
        id="task-detail-comments"
        className="m-0 mb-2 flex items-center gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3"
      >
        <MessageSquare size={COMMENT_ICON_SIZE} aria-hidden="true" />
        Comments{countSuffix}
      </h3>
      <CommentsListView
        comments={comments}
        isLoading={isLoading}
        error={error}
        storage={storage}
        onRemove={(id) => {
          void removeComment(id);
        }}
      />
      <TaskCommentsComposer
        storage={storage}
        taskId={taskId}
        onResolve={onResolve}
        t3={t3}
        addComment={addComment}
        saveError={saveError}
        setSaveError={setSaveError}
      />
    </section>
  );
}
