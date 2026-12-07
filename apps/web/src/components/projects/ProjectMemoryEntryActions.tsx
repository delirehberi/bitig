import { AlertTriangle, CheckCircle2, Pencil, Trash2 } from "lucide-react";
import type { ProjectMemoryEntryCardProps } from "./ProjectMemoryEntryCard";

const ICON_SIZE = 12;
const ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 hover:bg-paper-2 disabled:opacity-50";
const DANGER_ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-danger/40 bg-paper px-2 py-1 text-2xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50";

type ContradictionProps = Pick<ProjectMemoryEntryCardProps, "entry" | "canEdit" | "isBusy" | "onOpenContradiction">;

export function EntryContradiction({ entry, canEdit, isBusy, onOpenContradiction }: ContradictionProps) {
  if (!entry.contradiction) return null;
  const isSuperseded = entry.status === "superseded";
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-danger/35 bg-danger-soft p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 font-semibold text-danger">
          <AlertTriangle size={13} aria-hidden="true" />
          Flagged contradiction
        </span>
        {canEdit && !isSuperseded && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              onOpenContradiction(entry);
            }}
            className="rounded-md bg-accent px-2.5 py-1 text-2xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
          >
            Resolve contradiction
          </button>
        )}
      </div>
      <p className="m-0 text-2xs text-ink-2">{entry.contradiction.reason}</p>
      <p className="m-0 text-2xs text-ink">
        <strong className="font-semibold">Proposed:</strong> {entry.contradiction.proposedTitle}
      </p>
    </div>
  );
}

type ActionProps = Pick<ProjectMemoryEntryCardProps, "entry" | "isBusy" | "onVerify" | "onEdit" | "onRequestDelete">;

export function EntryActions({ entry, isBusy, onVerify, onEdit, onRequestDelete }: ActionProps) {
  const isSuperseded = entry.status === "superseded";
  const canVerify = !isSuperseded && (entry.status === "needs_verify" || entry.verifiedAt === null);
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
      {canVerify && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            onVerify(entry);
          }}
          className={ACTION_CLASS}
        >
          <CheckCircle2 size={ICON_SIZE} aria-hidden="true" />
          Mark verified
        </button>
      )}
      {!isSuperseded && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            onEdit(entry);
          }}
          className={ACTION_CLASS}
        >
          <Pencil size={ICON_SIZE} aria-hidden="true" />
          Edit
        </button>
      )}
      <button
        type="button"
        disabled={isBusy}
        onClick={() => {
          onRequestDelete(entry);
        }}
        className={DANGER_ACTION_CLASS}
      >
        <Trash2 size={ICON_SIZE} aria-hidden="true" />
        Delete
      </button>
    </div>
  );
}

type DeleteProps = Pick<ProjectMemoryEntryCardProps, "entry" | "isBusy" | "onCancelDelete" | "onConfirmDelete">;

export function EntryDeleteConfirmation({ entry, isBusy, onCancelDelete, onConfirmDelete }: DeleteProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger/35 bg-paper px-2.5 py-2 text-2xs">
      <span className="text-ink">Delete "{entry.title}"? This removes it from project memory.</span>
      <div className="flex items-center gap-1.5">
        <button type="button" disabled={isBusy} onClick={onCancelDelete} className={ACTION_CLASS}>
          Cancel
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            onConfirmDelete(entry);
          }}
          className={DANGER_ACTION_CLASS}
        >
          Confirm delete
        </button>
      </div>
    </div>
  );
}
