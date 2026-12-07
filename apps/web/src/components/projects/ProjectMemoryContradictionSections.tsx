import type { ProjectMemoryContradiction, ProjectMemoryContradictionAction, ProjectMemoryEntry } from "@bitig/core";
import { formatTimeAgo } from "../../domain/time-ago";
import { shortCommitSha } from "./memory-draft";

const ACTION_OPTIONS: readonly {
  readonly value: ProjectMemoryContradictionAction;
  readonly label: string;
  readonly hint: string;
}[] = [
  {
    value: "keep_existing",
    label: "Keep current entry",
    hint: "Dismiss the contradiction and keep the existing content.",
  },
  {
    value: "apply_proposed",
    label: "Apply proposed update",
    hint: "Update this entry in place using the proposed content below.",
  },
  {
    value: "supersede_with_proposed",
    label: "Supersede with new entry",
    hint: "Retire the current entry as superseded and publish a new entry.",
  },
];

interface CuratorNoteProps {
  readonly contradiction: ProjectMemoryContradiction;
  readonly sourceTaskLabel: string | null | undefined;
  readonly sourceRoleLabel: string | null | undefined;
}

export function CuratorNote({ contradiction, sourceTaskLabel, sourceRoleLabel }: CuratorNoteProps) {
  return (
    <div className="mb-4 rounded-md border border-danger/30 bg-danger-soft p-3 text-xs text-ink">
      <p className="m-0 font-semibold text-danger">Curator note</p>
      <p className="m-0 mt-1 whitespace-pre-wrap">{contradiction.reason}</p>
      <p className="m-0 mt-1.5 text-2xs text-ink-3">
        Flagged {formatTimeAgo(contradiction.flaggedAt)}
        {sourceTaskLabel ? ` · Task ${sourceTaskLabel}` : ""}
        {sourceRoleLabel ? ` · Role ${sourceRoleLabel}` : ""}
        {contradiction.sourceCommit ? ` · Commit ${shortCommitSha(contradiction.sourceCommit)}` : ""}
      </p>
    </div>
  );
}

export function EntryComparison({
  entry,
  contradiction,
}: {
  readonly entry: ProjectMemoryEntry;
  readonly contradiction: ProjectMemoryContradiction;
}) {
  return (
    <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
      <section className="rounded-md border border-rule bg-paper-2 p-3">
        <h3 className="m-0 mb-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">Current entry</h3>
        <p className="m-0 text-xs font-semibold text-ink">{entry.title}</p>
        <p className="m-0 mt-1 whitespace-pre-wrap text-xs text-ink-2">{entry.body}</p>
      </section>
      <section className="rounded-md border border-accent/40 bg-accent-soft p-3">
        <h3 className="m-0 mb-1.5 text-2xs font-semibold uppercase tracking-wider text-accent-ink">Proposed update</h3>
        <p className="m-0 text-xs font-semibold text-ink">{contradiction.proposedTitle}</p>
        <p className="m-0 mt-1 whitespace-pre-wrap text-xs text-ink-2">{contradiction.proposedBody}</p>
      </section>
    </div>
  );
}

interface ResolutionActionsProps {
  readonly action: ProjectMemoryContradictionAction;
  readonly saving: boolean;
  readonly onSelect: (action: ProjectMemoryContradictionAction) => void;
}

export function ResolutionActions({ action, saving, onSelect }: ResolutionActionsProps) {
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">Resolution action</legend>
      {ACTION_OPTIONS.map((option) => (
        <label
          key={option.value}
          className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-xs ${
            action === option.value
              ? "border-accent bg-accent-soft text-ink"
              : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
          }`}
        >
          <input
            type="radio"
            name="contradiction-action"
            value={option.value}
            checked={action === option.value}
            disabled={saving}
            onChange={() => {
              onSelect(option.value);
            }}
            className="mt-0.5"
          />
          <span>
            <span className="block font-semibold text-ink">{option.label}</span>
            <span className="block text-2xs text-ink-3">{option.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
