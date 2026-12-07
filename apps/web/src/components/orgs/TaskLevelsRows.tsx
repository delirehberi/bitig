import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import type { LevelDraft } from "./run-levels-draft";

export interface ReplacementPrompt {
  readonly removed: string[];
  readonly choices: Record<string, string>;
}

interface TaskLevelRowButtonsProps {
  readonly label: string;
  readonly index: number;
  readonly total: number;
  readonly isSaving: boolean;
  readonly onMove: (direction: -1 | 1) => void;
  readonly onRemove: () => void;
}

function TaskLevelRowButtons({ label, index, total, isSaving, onMove, onRemove }: TaskLevelRowButtonsProps) {
  return (
    <div className="flex items-center gap-1 pb-0.5">
      <button
        type="button"
        aria-label={`Move ${label} up`}
        disabled={isSaving || index === 0}
        onClick={() => {
          onMove(-1);
        }}
        className="rounded-md p-1 text-ink-3 hover:bg-paper-3 hover:text-ink disabled:opacity-40"
      >
        <ArrowUp size={14} />
      </button>
      <button
        type="button"
        aria-label={`Move ${label} down`}
        disabled={isSaving || index === total - 1}
        onClick={() => {
          onMove(1);
        }}
        className="rounded-md p-1 text-ink-3 hover:bg-paper-3 hover:text-ink disabled:opacity-40"
      >
        <ArrowDown size={14} />
      </button>
      <button
        type="button"
        aria-label={`Remove ${label}`}
        disabled={isSaving || total === 1}
        onClick={onRemove}
        className="rounded-md p-1 text-ink-3 hover:bg-danger-soft hover:text-danger disabled:opacity-40"
      >
        <Trash2 size={14} />
      </button>
    </div>
  );
}

interface TaskLevelRowProps {
  readonly draft: LevelDraft;
  readonly index: number;
  readonly total: number;
  readonly isSaving: boolean;
  readonly onUpdate: (patch: Partial<LevelDraft>) => void;
  readonly onMove: (direction: -1 | 1) => void;
  readonly onRemove: () => void;
}

export function TaskLevelRow({ draft, index, total, isSaving, onUpdate, onMove, onRemove }: TaskLevelRowProps) {
  const idBase = `task-level-${draft.rowId.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <li data-testid="task-level-row" className="rounded-md border border-rule bg-paper-2 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={`${idBase}-label`} className="block text-2xs font-semibold text-ink-2">
            Level name
          </label>
          <input
            id={`${idBase}-label`}
            type="text"
            value={draft.label}
            disabled={isSaving}
            maxLength={120}
            onChange={(e) => {
              onUpdate({ label: e.target.value });
            }}
            className="mt-1 w-full rounded-md border border-rule bg-paper px-2 py-1 text-sm text-ink"
          />
        </div>
        {draft.key && <code className="pb-1.5 font-mono text-2xs text-ink-3">{draft.key}</code>}
        <TaskLevelRowButtons
          label={draft.label}
          index={index}
          total={total}
          isSaving={isSaving}
          onMove={onMove}
          onRemove={onRemove}
        />
      </div>

      <label htmlFor={`${idBase}-description`} className="mt-2 block text-2xs font-semibold text-ink-2">
        When to use
      </label>
      <textarea
        id={`${idBase}-description`}
        rows={2}
        value={draft.description}
        disabled={isSaving}
        maxLength={1000}
        onChange={(e) => {
          onUpdate({ description: e.target.value });
        }}
        className="mt-1 w-full rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink"
      />
    </li>
  );
}

interface ReplacementGroupProps {
  readonly replacement: ReplacementPrompt;
  readonly keptChoices: readonly { readonly key: string; readonly label: string }[];
  readonly isSaving: boolean;
  readonly onChange: (next: ReplacementPrompt) => void;
  readonly onConfirm: (choices: Record<string, string>) => void;
  readonly onCancel: () => void;
}

function ReplacementChoiceRow({
  removedKey,
  value,
  keptChoices,
  onSelect,
}: {
  readonly removedKey: string;
  readonly value: string;
  readonly keptChoices: ReplacementGroupProps["keptChoices"];
  readonly onSelect: (nextValue: string) => void;
}) {
  return (
    <label className="flex flex-wrap items-center gap-2">
      <span className="font-mono">{removedKey}</span>
      <span>→</span>
      <select
        aria-label={`Replacement for ${removedKey}`}
        value={value}
        onChange={(e) => {
          onSelect(e.target.value);
        }}
        className="rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink"
      >
        {keptChoices.map((choice) => (
          <option key={choice.key} value={choice.key}>
            {choice.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TaskLevelReplacementGroup(props: ReplacementGroupProps) {
  const { replacement, keptChoices, isSaving, onChange, onConfirm, onCancel } = props;
  return (
    <div
      role="group"
      aria-label="Choose replacement levels"
      className="mt-4 flex flex-col gap-2 rounded-md border border-accent/30 bg-accent-soft p-3 text-xs text-accent-ink"
    >
      <p className="m-0 font-semibold">
        Some removed levels are still used by tasks or projects. Which level replaces each?
      </p>
      {replacement.removed.map((key) => (
        <ReplacementChoiceRow
          key={key}
          removedKey={key}
          value={replacement.choices[key] ?? ""}
          keptChoices={keptChoices}
          onSelect={(nextValue) => {
            onChange({ ...replacement, choices: { ...replacement.choices, [key]: nextValue } });
          }}
        />
      ))}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={isSaving}
          onClick={() => {
            onConfirm(replacement.choices);
          }}
          className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper disabled:opacity-50"
        >
          Replace and save
        </button>
        <button
          type="button"
          disabled={isSaving}
          onClick={onCancel}
          className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs text-ink-2"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
