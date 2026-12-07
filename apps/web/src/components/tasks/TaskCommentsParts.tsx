import { Bot, Paperclip, Trash2, User } from "lucide-react";
import type { Comment, StorageProvider, T3ModelSelection } from "@bitig/core";
import { T3ModelPicker } from "./T3ModelPicker";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Markdown } from "../Markdown";
import type { TaskCommentsT3Context } from "./t3-run-state";

export const COMMENT_ICON_SIZE = 12;

interface CommentItemProps {
  readonly comment: Comment;
  readonly storage: StorageProvider;
  readonly onDelete: () => void;
}

function CommentItem({ comment, storage, onDelete }: CommentItemProps) {
  const isAgent = comment.authorType === "agent";
  const name = comment.author ?? (isAgent ? "Agent" : "You");
  return (
    <li className="rounded-md border border-rule bg-paper-2 px-3 py-2">
      <div className="mb-1 flex items-center gap-1.5 text-2xs text-ink-3">
        {isAgent ? (
          <Bot size={COMMENT_ICON_SIZE} aria-hidden="true" />
        ) : (
          <User size={COMMENT_ICON_SIZE} aria-hidden="true" />
        )}
        <span className="font-semibold text-ink-2">{name}</span>
        {isAgent && comment.author !== undefined && <span>(agent)</span>}
        <time dateTime={comment.createdAt} title={formatFullTimestamp(comment.createdAt)}>
          {formatTimeAgo(comment.createdAt)}
        </time>
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete comment by ${name}`}
          className="ml-auto text-ink-3 transition-colors hover:text-danger"
        >
          <Trash2 size={COMMENT_ICON_SIZE} aria-hidden="true" />
        </button>
      </div>
      <Markdown content={comment.body} storage={storage} className="text-sm text-ink" />
    </li>
  );
}

interface CommentT3OptionsPanelProps {
  readonly taskId: string;
  readonly t3: TaskCommentsT3Context;
  readonly showModelPicker: boolean;
  readonly canSwitch: boolean;
  readonly switchSelection: T3ModelSelection | null;
  readonly onSelectModel: (selection: T3ModelSelection | null) => void;
  readonly startFreshSession: boolean;
  readonly onToggleFreshSession: (checked: boolean) => void;
  readonly isSaving: boolean;
}

export function CommentT3OptionsPanel({
  taskId,
  t3,
  showModelPicker,
  canSwitch,
  switchSelection,
  onSelectModel,
  startFreshSession,
  onToggleFreshSession,
  isSaving,
}: CommentT3OptionsPanelProps) {
  const disabled = isSaving || !canSwitch;
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {showModelPicker && (
        <T3ModelPicker
          idSuffix={`reply-${taskId}`}
          keepLabel={`Keep current model (${t3.run.model ?? "default model"})`}
          capabilities={t3.capabilities}
          value={switchSelection}
          onChange={onSelectModel}
          disabled={disabled}
        />
      )}
      <label className="inline-flex items-center gap-1.5 text-xs text-ink-2">
        <input
          type="checkbox"
          checked={startFreshSession}
          disabled={disabled}
          onChange={(e) => {
            onToggleFreshSession(e.target.checked);
          }}
        />
        Start in fresh T3 session (from checkpoint)
      </label>
      {!canSwitch && (
        <p className="m-0 text-2xs text-ink-3">
          The model or session can change once the T3 thread waits for you or its turn ends.
        </p>
      )}
    </div>
  );
}

interface CommentFormFooterProps {
  readonly isBusy: boolean;
  readonly isSaving: boolean;
  readonly canSubmit: boolean;
  readonly onAttach: () => void;
  readonly onResolveSubmit: (() => void) | undefined;
}

export function CommentFormFooter({
  isBusy,
  isSaving,
  canSubmit,
  onAttach,
  onResolveSubmit,
}: CommentFormFooterProps) {
  return (
    <div className="mt-2 flex items-center justify-between gap-2">
      <button
        type="button"
        onClick={onAttach}
        aria-label="Attach file"
        title="Attach file"
        disabled={isBusy}
        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50 focus-visible:outline-focus"
      >
        <Paperclip size={13} aria-hidden="true" />
        <span>Attach file</span>
      </button>
      <div className="flex items-center gap-2">
        {onResolveSubmit && (
          <button
            type="button"
            disabled={!canSubmit}
            onClick={onResolveSubmit}
            className="rounded-md border border-accent/30 bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-ink transition-colors hover:opacity-90 disabled:opacity-50"
          >
            Comment & resolve
          </button>
        )}
        <button
          type="submit"
          disabled={!canSubmit}
          className="rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50"
        >
          {isSaving ? "Saving\u2026" : "Comment"}
        </button>
      </div>
    </div>
  );
}

interface CommentsListViewProps {
  readonly comments: readonly Comment[];
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly storage: StorageProvider;
  readonly onRemove: (id: string) => void;
}

export function CommentsListView({
  comments,
  isLoading,
  error,
  storage,
  onRemove,
}: CommentsListViewProps) {
  return (
    <>
      {isLoading && <p className="m-0 mb-2 text-sm text-ink-3">Loading comments{"\u2026"}</p>}
      {error && (
        <p role="alert" className="m-0 mb-2 text-sm text-danger">
          {error}
        </p>
      )}
      {!isLoading && !error && comments.length === 0 && (
        <p className="m-0 mb-2 text-sm text-ink-3">No comments yet</p>
      )}
      {comments.length > 0 && (
        <ul className="m-0 mb-3 flex list-none flex-col gap-2 p-0">
          {comments.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              storage={storage}
              onDelete={() => {
                onRemove(comment.id);
              }}
            />
          ))}
        </ul>
      )}
    </>
  );
}
