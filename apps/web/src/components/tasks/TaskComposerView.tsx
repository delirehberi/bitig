import type { DragEvent } from "react";
import type { T3ModelSelection } from "@bitig/core";
import type { useStagedCommentAttachments } from "./comment-attachments";
import { CommentDraftAndFileFields, StagedCommentAttachmentList } from "./StagedCommentAttachmentList";
import { composerVisuals, type ComposerFlags } from "./composer-flags";
import { ComposerRouteStrip, ComposerToolbar } from "./TaskComposerParts";
import type { TaskCommentsT3Context } from "./t3-run-state";

type ComposerAttachmentState = ReturnType<typeof useStagedCommentAttachments>;

export interface TaskComposerViewProps {
  readonly taskId: string;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly flags: ComposerFlags;
  readonly resolvedAgentName: string;
  readonly needsHuman: boolean;
  readonly onResolve: (() => void) | undefined;
  readonly onAttachClick: (() => void) | undefined;
  readonly draft: string;
  readonly setDraft: (v: string) => void;
  readonly isBusy: boolean;
  readonly isSaving: boolean;
  readonly canSubmit: boolean;
  readonly saveError: string | null;
  readonly attachments: ComposerAttachmentState;
  readonly setModelSelection: (s: T3ModelSelection | null) => void;
  readonly setFreshSession: (v: boolean) => void;
  readonly setSteer: (v: boolean) => void;
  readonly onSubmit: () => void;
}

function handleFormDrop(
  e: DragEvent<HTMLFormElement>,
  setIsDragging: (v: boolean) => void,
  stageFiles: (files: FileList) => Promise<void>,
) {
  e.preventDefault();
  setIsDragging(false);
  if (e.dataTransfer.files.length > 0) void stageFiles(e.dataTransfer.files);
}

interface ComposerDraftFieldsProps {
  readonly taskId: string;
  readonly draft: string;
  readonly setDraft: (v: string) => void;
  readonly placeholder: string;
  readonly isBusy: boolean;
  readonly saveError: string | null;
  readonly attachments: ComposerAttachmentState;
  readonly onSubmit: () => void;
}

function ComposerDraftFields(props: ComposerDraftFieldsProps) {
  const { attachments } = props;
  return (
    <>
      <CommentDraftAndFileFields
        inputId={`composer-draft-${props.taskId}`}
        labelText="Message"
        draft={props.draft}
        placeholder={props.placeholder}
        textareaClassName="block w-full resize-none border-0 bg-transparent px-3 pt-2 pb-1 text-sm text-ink placeholder:text-ink-3 focus:outline-none"
        fileInputRef={attachments.fileInputRef}
        onDraftChange={props.setDraft}
        onStageFiles={(files) => {
          void attachments.stageFiles(files);
        }}
        onSubmitShortcut={props.onSubmit}
      />
      <StagedCommentAttachmentList
        items={attachments.stagedAttachments}
        disabled={props.isBusy}
        onRemove={attachments.removeStagedAttachment}
        className="px-3 pt-1 pb-1.5"
      />
      {props.saveError && (
        <p role="alert" className="m-0 px-3 py-1 text-xs text-danger">
          {props.saveError}
        </p>
      )}
    </>
  );
}

function TaskComposerInner({
  props,
  placeholder,
}: {
  readonly props: TaskComposerViewProps;
  readonly placeholder: string;
}) {
  return (
    <>
      <ComposerRouteStrip
        taskId={props.taskId}
        t3={props.t3}
        flags={props.flags}
        onSteerChange={props.setSteer}
        resolvedAgentName={props.resolvedAgentName}
        needsHuman={props.needsHuman}
        onResolve={props.onResolve}
      />
      <ComposerDraftFields
        taskId={props.taskId}
        draft={props.draft}
        setDraft={props.setDraft}
        placeholder={placeholder}
        isBusy={props.isBusy}
        saveError={props.saveError}
        attachments={props.attachments}
        onSubmit={props.onSubmit}
      />
      <ComposerToolbar
        taskId={props.taskId}
        t3={props.t3}
        flags={props.flags}
        onSelectModel={props.setModelSelection}
        onToggleFreshSession={props.setFreshSession}
        isBusy={props.isBusy}
        isSaving={props.isSaving}
        canSubmit={props.canSubmit}
        onTriggerAttach={() => {
          if (props.onAttachClick) props.onAttachClick();
          props.attachments.fileInputRef.current?.click();
        }}
      />
    </>
  );
}

export function TaskComposerView(props: TaskComposerViewProps) {
  const { borderClass, placeholder } = composerVisuals(
    props.attachments.isDragging,
    props.flags,
    props.resolvedAgentName,
  );

  return (
    <form
      data-comment-composer="true"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        props.attachments.setIsDragging(true);
      }}
      onDragLeave={() => {
        props.attachments.setIsDragging(false);
      }}
      onDrop={(e) => {
        handleFormDrop(e, props.attachments.setIsDragging, props.attachments.stageFiles);
      }}
      className={`overflow-hidden rounded-md border bg-paper transition-colors ${borderClass}`}
    >
      <TaskComposerInner props={props} placeholder={placeholder} />
    </form>
  );
}
