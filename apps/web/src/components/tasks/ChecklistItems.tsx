import {
  formatDuration,
  moveChecklistItem,
  removeChecklistItem,
  renameChecklistItem,
  setChecklistItemDone,
  startChecklistItem,
  type ChecklistItem,
} from "@bitig/core";
import { ArrowDown, ArrowUp, Clock, Play, Plus, X } from "lucide-react";
import { formatTimeAgo } from "../../domain/time-ago";
import { InlineMarkdown } from "../Markdown";

const ICON_SIZE = 14;
const EDITOR_BUTTON_CLASS =
  "rounded-md p-1 text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-30 focus-visible:outline-focus";

interface ViewItemStatusProps {
  readonly item: ChecklistItem;
  readonly spentMs: number | undefined;
  readonly canStart: boolean;
  readonly onStart: () => void;
}

function ChecklistViewItemStatus({ item, spentMs, canStart, onStart }: ViewItemStatusProps) {
  return (
    <div className="flex items-center gap-1.5 text-2xs text-ink-3">
      {item.done && spentMs !== undefined && (
        <span
          title="Time spent on subtask"
          className="inline-flex items-center gap-1 rounded-pill bg-paper-2 px-2 py-0.5 font-mono font-semibold text-ink-2"
        >
          <Clock size={10} aria-hidden="true" />
          {formatDuration(spentMs)}
        </span>
      )}
      {item.done && item.completedAt && (
        <span title={`Completed at ${item.completedAt}`}>{formatTimeAgo(item.completedAt)}</span>
      )}
      {!item.done && item.startedAt && (
        <span
          title={`Started at ${item.startedAt}`}
          className="inline-flex items-center gap-1 rounded-pill bg-accent-soft px-2 py-0.5 font-medium text-accent-ink"
        >
          <Clock size={10} aria-hidden="true" />
          Started {formatTimeAgo(item.startedAt)}
        </span>
      )}
      {canStart && (
        <button
          type="button"
          aria-label={`Start subtask: ${item.text}`}
          title="Record start time for this subtask"
          onClick={onStart}
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-1.5 py-0.5 text-2xs font-medium text-ink-2 transition-colors hover:text-ink focus-visible:outline-focus"
        >
          <Play size={10} aria-hidden="true" />
          Start
        </button>
      )}
    </div>
  );
}

interface ViewItemProps {
  readonly items: readonly ChecklistItem[];
  readonly item: ChecklistItem;
  readonly index: number;
  readonly spentMs: number | undefined;
  readonly onToggle: ((next: ChecklistItem[]) => void) | undefined;
}

export function ChecklistViewItem({ items, item, index, spentMs, onToggle }: ViewItemProps) {
  const inputId = `checklist-view-${String(index)}`;
  return (
    <li className="flex flex-wrap items-start justify-between gap-2">
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <input
          type="checkbox"
          id={inputId}
          checked={item.done}
          disabled={!onToggle}
          onChange={(e) => {
            onToggle?.(setChecklistItemDone(items, index, e.target.checked));
          }}
          className="mt-0.5 rounded border-rule text-accent focus-visible:outline-focus"
        />
        <label htmlFor={inputId} className={`text-sm ${item.done ? "text-ink-3 line-through" : "text-ink"}`}>
          <InlineMarkdown text={item.text} />
        </label>
      </div>
      <ChecklistViewItemStatus
        item={item}
        spentMs={spentMs}
        canStart={Boolean(!item.done && !item.startedAt && onToggle)}
        onStart={() => {
          onToggle?.(startChecklistItem(items, index, new Date().toISOString()));
        }}
      />
    </li>
  );
}

interface EditorItemProps {
  readonly items: readonly ChecklistItem[];
  readonly item: ChecklistItem;
  readonly index: number;
  readonly disabled: boolean;
  readonly onChange: (next: ChecklistItem[]) => void;
}

function ChecklistEditorActionButtons({ items, item, index, disabled, onChange }: EditorItemProps) {
  return (
    <>
      <button
        type="button"
        aria-label={`Move up: ${item.text}`}
        disabled={disabled || index === 0}
        onClick={() => {
          onChange(moveChecklistItem(items, index, index - 1));
        }}
        className={EDITOR_BUTTON_CLASS}
      >
        <ArrowUp size={ICON_SIZE} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`Move down: ${item.text}`}
        disabled={disabled || index === items.length - 1}
        onClick={() => {
          onChange(moveChecklistItem(items, index, index + 1));
        }}
        className={EDITOR_BUTTON_CLASS}
      >
        <ArrowDown size={ICON_SIZE} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`Remove: ${item.text}`}
        disabled={disabled}
        onClick={() => {
          onChange(removeChecklistItem(items, index));
        }}
        className={`${EDITOR_BUTTON_CLASS} hover:bg-danger-soft hover:text-danger`}
      >
        <X size={ICON_SIZE} aria-hidden="true" />
      </button>
    </>
  );
}

export function ChecklistEditorItem(props: EditorItemProps) {
  const { items, item, index, disabled, onChange } = props;
  return (
    <li className="flex items-center gap-2">
      <input
        type="checkbox"
        checked={item.done}
        aria-label={`Done: ${item.text}`}
        disabled={disabled}
        onChange={(e) => {
          onChange(setChecklistItemDone(items, index, e.target.checked));
        }}
        className="rounded border-rule text-accent focus-visible:outline-focus"
      />
      <input
        type="text"
        value={item.text}
        aria-label={`Subtask ${String(index + 1)}`}
        disabled={disabled}
        onChange={(e) => {
          onChange(renameChecklistItem(items, index, e.target.value));
        }}
        className={`min-w-0 flex-1 rounded-md border border-rule bg-paper-2 px-2 py-1 text-sm focus-visible:outline-focus ${
          item.done ? "text-ink-3 line-through" : "text-ink"
        }`}
      />
      <ChecklistEditorActionButtons {...props} />
    </li>
  );
}

interface SubtaskAddInputProps {
  readonly draft: string;
  readonly disabled?: boolean | undefined;
  readonly onDraftChange: (next: string) => void;
  readonly onAdd: () => void;
}

export function ChecklistSubtaskAddInput({ draft, disabled = false, onDraftChange, onAdd }: SubtaskAddInputProps) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="text"
        value={draft}
        aria-label="New subtask"
        placeholder="Add a subtask"
        disabled={disabled}
        onChange={(e) => {
          onDraftChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onAdd();
          }
        }}
        className="min-w-0 flex-1 rounded-md border border-rule bg-paper-2 px-2 py-1 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
      />
      <button
        type="button"
        onClick={onAdd}
        disabled={disabled || !draft.trim()}
        className="inline-flex items-center gap-1 rounded-md border border-rule px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50"
      >
        <Plus size={ICON_SIZE} aria-hidden="true" />
        Add
      </button>
    </div>
  );
}
