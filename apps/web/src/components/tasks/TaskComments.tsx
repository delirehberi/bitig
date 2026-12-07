import { useState, type DragEvent } from "react";
import { MessageSquare } from "lucide-react";
import type { Comment, StorageProvider } from "@bitig/core";
import { useComments } from "../../hooks/useComments";
import type { TaskCommentsT3Context } from "./t3-run-state";
import { CommentDraftAndFileFields, StagedCommentAttachmentList } from "./StagedCommentAttachmentList";
import { TaskComposer } from "./TaskComposer";
import { useCommentComposerState } from "./comment-composer-state";
import { COMMENT_ICON_SIZE, CommentFormFooter, CommentT3OptionsPanel, CommentsListView } from "./TaskCommentsParts";

export { TaskComposer };
export type { TaskCommentsT3Context };

interface TaskCommentsProps {
  readonly storage: StorageProvider;
  readonly taskId: string;
  readonly onResolve?: (() => void) | undefined;
  readonly t3?: TaskCommentsT3Context | undefined;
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

type CommentComposerState = ReturnType<typeof useCommentComposerState>;

interface CommentComposerFieldsProps {
  readonly taskId: string;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly saveError: string | null;
  readonly composer: CommentComposerState;
  readonly onSubmit: () => void;
}

function CommentT3AndErrorSlot({ taskId, t3, saveError, composer }: Omit<CommentComposerFieldsProps, "onSubmit">) {
  const { isSaving, t3State, setModelSelection, setFreshSession } = composer;
  return (
    <>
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
    </>
  );
}

function CommentComposerFields({ taskId, t3, saveError, composer, onSubmit }: CommentComposerFieldsProps) {
  const { draft, setDraft, staging, isBusy } = composer;
  return (
    <>
      <CommentDraftAndFileFields
        inputId={`comment-draft-${taskId}`}
        labelText="Add a comment"
        draft={draft}
        placeholder={"Add a comment or answer a question…"}
        textareaClassName="w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        fileInputRef={staging.fileInputRef}
        onDraftChange={setDraft}
        onStageFiles={(files) => {
          void staging.stageFiles(files);
        }}
        onSubmitShortcut={onSubmit}
      />
      <StagedCommentAttachmentList
        items={staging.stagedAttachments}
        disabled={isBusy}
        onRemove={staging.removeStagedAttachment}
        className="mt-2"
      />
      <CommentT3AndErrorSlot taskId={taskId} t3={t3} saveError={saveError} composer={composer} />
    </>
  );
}

interface TaskCommentsFormViewProps {
  readonly taskId: string;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly saveError: string | null;
  readonly composer: CommentComposerState;
  readonly hasResolve: boolean;
}

function TaskCommentsFormView({ taskId, t3, saveError, composer, hasResolve }: TaskCommentsFormViewProps) {
  const { staging, isSaving, isBusy, canSubmit, submit } = composer;
  const dragClass = staging.isDragging
    ? "rounded-md border border-dashed border-accent bg-accent-soft/20 p-1.5 transition-colors"
    : "";
  const onSubmit = () => {
    void submit();
  };

  return (
    <form
      data-comment-composer="true"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        staging.setIsDragging(true);
      }}
      onDragLeave={() => {
        staging.setIsDragging(false);
      }}
      onDrop={(e) => {
        handleCommentDrop(e, staging.setIsDragging, staging.stageFiles);
      }}
      className={dragClass}
    >
      <CommentComposerFields taskId={taskId} t3={t3} saveError={saveError} composer={composer} onSubmit={onSubmit} />
      <CommentFormFooter
        isBusy={isBusy}
        isSaving={isSaving}
        canSubmit={canSubmit}
        onAttach={() => {
          staging.fileInputRef.current?.click();
        }}
        onResolveSubmit={hasResolve ? () => void submit(true) : undefined}
      />
    </form>
  );
}

function TaskCommentsComposer({
  storage,
  taskId,
  onResolve,
  t3,
  addComment,
  saveError,
  setSaveError,
}: {
  readonly storage: StorageProvider;
  readonly taskId: string;
  readonly onResolve: (() => void) | undefined;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly addComment: (body: string) => Promise<Comment>;
  readonly saveError: string | null;
  readonly setSaveError: (err: string | null) => void;
}) {
  const composer = useCommentComposerState({ storage, taskId, onResolve, t3, addComment, setSaveError });
  return (
    <TaskCommentsFormView
      taskId={taskId}
      t3={t3}
      saveError={saveError}
      composer={composer}
      hasResolve={onResolve !== undefined}
    />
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
