import type { WorkStallAction } from "@bitig/core";
import { AlertTriangle, Clock } from "lucide-react";
import type { WorkStallView } from "../../services/work-stalls";

const ACTION_LABELS: Readonly<Record<WorkStallAction, string>> = {
  restart: "Restart",
  skip: "Skip",
  remove: "Remove",
};

const ACTION_BUTTON_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-50 focus-visible:outline-focus sm:min-h-0 sm:px-2.5 sm:py-1 sm:text-2xs";
const REMOVE_BUTTON_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-danger transition-colors hover:bg-paper-3 disabled:opacity-50 focus-visible:outline-focus sm:min-h-0 sm:px-2.5 sm:py-1 sm:text-2xs";

/** Pill badge marking a stalled task, queue entry, or queue (#BIT-457). */
export function StalledBadge({ reason }: { readonly reason?: string | undefined }) {
  return (
    <span
      title={reason ? `Stalled: ${reason}` : "Stalled"}
      className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-danger/30 bg-danger-soft px-2 py-0.5 text-2xs font-semibold text-danger"
    >
      <AlertTriangle size={11} aria-hidden="true" className="shrink-0" />
      Stalled
    </span>
  );
}

interface StalledActionButtonsProps {
  readonly stall: WorkStallView;
  readonly busy?: boolean | undefined;
  readonly canAct?: boolean | undefined;
  readonly onAction: (stallId: string, action: WorkStallAction) => void;
}

/** Person-only actions (`restart`, `skip`, `remove`) offered by the server for an open stall. */
export function StalledActionButtons({ stall, busy = false, canAct = true, onAction }: StalledActionButtonsProps) {
  if (!canAct || stall.actions.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {stall.actions.map((action) => (
        <button
          key={action}
          type="button"
          disabled={busy}
          className={action === "remove" ? REMOVE_BUTTON_CLASS : ACTION_BUTTON_CLASS}
          onClick={(event) => {
            event.stopPropagation();
            onAction(stall.id, action);
          }}
        >
          {ACTION_LABELS[action]}
        </button>
      ))}
    </div>
  );
}

interface StalledNoteProps {
  readonly stall: WorkStallView | undefined;
  readonly compact?: boolean | undefined;
  readonly busy?: boolean | undefined;
  readonly canAct?: boolean | undefined;
  readonly onAction?: ((stallId: string, action: WorkStallAction) => void) | undefined;
}

/** Callout explaining why work stalled, with optional person actions for detail/queue/overview views. */
export function StalledNote({ stall, compact = false, busy = false, canAct = true, onAction }: StalledNoteProps) {
  if (!stall) return null;
  return (
    <div
      role="note"
      aria-label="Stalled"
      className="flex flex-col gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-ink sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />
        <div className="min-w-0 flex-1 break-words">
          <span className="font-semibold text-danger">Stalled: </span>
          <span className={compact ? "line-clamp-2" : "whitespace-pre-wrap"}>{stall.reason}</span>
        </div>
      </div>
      {onAction && <StalledActionButtons stall={stall} busy={busy} canAct={canAct} onAction={onAction} />}
    </div>
  );
}

/** Plain-words queue waiting reason shown on task cards when a queued task is waiting. */
export function QueueWaitingNote({
  reason,
  compact = false,
}: {
  readonly reason: string | null | undefined;
  readonly compact?: boolean | undefined;
}) {
  if (!reason) return null;
  return (
    <div
      role="note"
      aria-label="Queue status"
      className="flex items-start gap-2 rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink-2"
    >
      <Clock size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-3" />
      <span className={`min-w-0 flex-1 break-words ${compact ? "line-clamp-2" : ""}`}>{reason}</span>
    </div>
  );
}
