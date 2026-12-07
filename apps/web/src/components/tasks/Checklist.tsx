import { useState } from "react";
import {
  addChecklistItem,
  checklistProgress,
  currentChecklistStep,
  getSubtaskTimings,
  type ChecklistItem,
  type Task,
} from "@bitig/core";
import { ListChecks, Play } from "lucide-react";
import { ChecklistEditorItem, ChecklistSubtaskAddInput, ChecklistViewItem } from "./ChecklistItems";

/** `2/5` badge for cards and rows; renders nothing for a task without a checklist. */
export function ChecklistProgressBadge({ checklist }: { readonly checklist: readonly ChecklistItem[] | undefined }) {
  const { done, total } = checklistProgress(checklist);
  if (total === 0) return null;
  const complete = done === total;
  return (
    <span
      title={`${String(done)} of ${String(total)} subtasks done`}
      className={`inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-2xs font-semibold tabular-nums ${
        complete ? "bg-ok-soft text-ok" : "bg-paper-2 text-ink-2"
      }`}
    >
      <ListChecks size={12} aria-hidden="true" />
      {done}/{total}
    </span>
  );
}

/** The step being worked on now, beside the `x/y` badge; renders nothing when no step is started. */
export function CurrentChecklistStep({ checklist }: { readonly checklist: readonly ChecklistItem[] | undefined }) {
  const step = currentChecklistStep(checklist);
  if (!step) return null;
  return (
    <span
      title={`Working on: ${step.text}`}
      className="inline-flex min-w-0 max-w-xs items-center gap-1 text-2xs text-ink-2"
    >
      <Play size={11} aria-hidden="true" />
      <span className="truncate">{step.text}</span>
    </span>
  );
}

interface ChecklistViewProps {
  readonly checklist: readonly ChecklistItem[] | undefined;
  /** Called with the whole next list; omit for a read-only view. */
  readonly onToggle?: ((next: ChecklistItem[]) => void) | undefined;
  /** Optional parent task used to compute subtask spent durations. */
  readonly task?: Task | undefined;
}

/** Checkable list for the task detail view, with an inline input to add subtasks when editable. */
export function ChecklistView({ checklist, onToggle, task }: ChecklistViewProps) {
  const [draft, setDraft] = useState("");
  const items = checklist ?? [];
  const timings = task
    ? getSubtaskTimings({ ...task, ...(items.length > 0 ? { checklist: [...items] } : {}) })
    : undefined;

  function addDraft() {
    const text = draft.trim();
    if (!text || !onToggle) return;
    onToggle(addChecklistItem(items, text));
    setDraft("");
  }

  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 ? (
        <span className="text-sm text-ink-3">No subtasks</span>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {items.map((item, index) => (
            <ChecklistViewItem
              key={index}
              items={items}
              item={item}
              index={index}
              spentMs={timings?.[index]?.spentMs}
              onToggle={onToggle}
            />
          ))}
        </ul>
      )}
      {onToggle && <ChecklistSubtaskAddInput draft={draft} onDraftChange={setDraft} onAdd={addDraft} />}
    </div>
  );
}

interface ChecklistEditorProps {
  readonly items: readonly ChecklistItem[];
  readonly onChange: (next: ChecklistItem[]) => void;
  readonly disabled?: boolean;
}

/** Full editor for the task form: check, rename, reorder, remove and add items. */
export function ChecklistEditor({ items, onChange, disabled = false }: ChecklistEditorProps) {
  const [draft, setDraft] = useState("");

  function addDraft() {
    const text = draft.trim();
    if (!text) return;
    onChange(addChecklistItem(items, text));
    setDraft("");
  }

  return (
    <div className="flex flex-col gap-2">
      {items.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {items.map((item, index) => (
            <ChecklistEditorItem
              key={index}
              items={items}
              item={item}
              index={index}
              disabled={disabled}
              onChange={onChange}
            />
          ))}
        </ul>
      )}
      <ChecklistSubtaskAddInput draft={draft} disabled={disabled} onDraftChange={setDraft} onAdd={addDraft} />
    </div>
  );
}
