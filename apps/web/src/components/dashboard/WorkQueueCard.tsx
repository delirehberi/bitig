import { useState } from "react";
import { representativeWorkQueueEntries, type RunLevel } from "@bitig/core";
import { Link } from "../../routing/Link";
import { taskHref } from "../../routing/router";
import type { WorkQueueEntryView, WorkQueueView } from "../../services/work-queue";
import {
  canRetryEntry,
  canSkipEntry,
  ENTRY_STATE_LABELS,
  laneProgress,
  nextLevelUp,
  QUEUE_STATE_LABELS,
  queueControls,
  queueTitle,
} from "./work-queue-model";

const CONTROL_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-50 focus-visible:outline-focus sm:min-h-0 sm:py-1 sm:text-2xs";
const DANGER_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-danger transition-colors hover:bg-paper-3 disabled:opacity-50 focus-visible:outline-focus sm:min-h-0 sm:py-1 sm:text-2xs";
const BADGE_CLASS = "rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs font-semibold text-ink-2";

function actionKey(kind: "queue" | "item", id: string, action: string): string {
  return `${kind}:${id}:${action}`;
}

interface ItemActionsProps {
  readonly entry: WorkQueueEntryView;
  readonly higher: RunLevel | null;
  readonly pending: ReadonlySet<string>;
  readonly onSkip: (entry: WorkQueueEntryView) => void;
  readonly onRetry: (entry: WorkQueueEntryView, level?: string) => void;
}

function WorkQueueItemActions({ entry, higher, pending, onSkip, onRetry }: ItemActionsProps) {
  const skippable = canSkipEntry(entry.state);
  const retryable = canRetryEntry(entry.state);
  if (!skippable && !retryable) return null;

  const skipBusy = pending.has(actionKey("item", entry.id, "skip"));
  const retryBusy = pending.has(actionKey("item", entry.id, "retry"));
  const levelUpTitle = higher ? `Run on ${higher.label}` : "The task is already on the highest run level";

  return (
    <div className="flex flex-wrap gap-2">
      {skippable && (
        <button
          type="button"
          className={CONTROL_CLASS}
          disabled={skipBusy}
          onClick={() => {
            onSkip(entry);
          }}
        >
          Skip
        </button>
      )}
      {retryable && (
        <>
          <button
            type="button"
            className={CONTROL_CLASS}
            disabled={retryBusy}
            onClick={() => {
              onRetry(entry);
            }}
          >
            Retry
          </button>
          <button
            type="button"
            className={CONTROL_CLASS}
            title={levelUpTitle}
            disabled={retryBusy || higher === null}
            onClick={() => {
              if (higher) onRetry(entry, higher.key);
            }}
          >
            Retry on next level up
          </button>
        </>
      )}
    </div>
  );
}

interface ItemRowProps {
  readonly entry: WorkQueueEntryView;
  readonly levels: readonly RunLevel[];
  readonly pending: ReadonlySet<string>;
  readonly onSkip: (entry: WorkQueueEntryView) => void;
  readonly onRetry: (entry: WorkQueueEntryView, level?: string) => void;
}

function WorkQueueItemRow({ entry, levels, pending, onSkip, onRetry }: ItemRowProps) {
  const taskRef = entry.taskCode ?? entry.taskId;
  const higher = nextLevelUp(levels, entry.resolvedSelection);

  return (
    <li className="flex flex-col gap-2 border-t border-rule pt-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={taskHref(taskRef)} className="font-mono text-sm font-semibold text-accent-ink hover:underline">
            {taskRef}
          </Link>
          {entry.taskTitle && <span className="min-w-0 break-words text-sm text-ink">{entry.taskTitle}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
          <span className={BADGE_CLASS}>{ENTRY_STATE_LABELS[entry.state]}</span>
          {entry.waitingReason && <span className="break-words">{entry.waitingReason}</span>}
          {entry.umbrellaTaskId && (
            <Link href={taskHref(entry.umbrellaTaskId)} className="font-semibold text-accent-ink hover:underline">
              Lane umbrella
            </Link>
          )}
        </div>
      </div>
      <WorkQueueItemActions entry={entry} higher={higher} pending={pending} onSkip={onSkip} onRetry={onRetry} />
    </li>
  );
}

interface CancelControlsProps {
  readonly confirming: boolean;
  readonly busy: boolean;
  readonly onConfirmChange: (confirming: boolean) => void;
  readonly onCancelQueue: () => void;
}

function CancelQueueControls({ confirming, busy, onConfirmChange, onCancelQueue }: CancelControlsProps) {
  if (!confirming) {
    return (
      <button
        type="button"
        className={DANGER_CLASS}
        onClick={() => {
          onConfirmChange(true);
        }}
      >
        Cancel queue
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        className={DANGER_CLASS}
        disabled={busy}
        onClick={() => {
          onConfirmChange(false);
          onCancelQueue();
        }}
      >
        Confirm cancel
      </button>
      <button
        type="button"
        className={CONTROL_CLASS}
        onClick={() => {
          onConfirmChange(false);
        }}
      >
        Keep queue
      </button>
    </>
  );
}

interface QueueHeaderControlsProps {
  readonly queue: WorkQueueView;
  readonly pending: ReadonlySet<string>;
  readonly onQueueAction: (queue: WorkQueueView, action: "pause" | "resume" | "cancel") => void;
}

function WorkQueueHeaderControls({ queue, pending, onQueueAction }: QueueHeaderControlsProps) {
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const controls = queueControls(queue.state);
  const busy = (action: string) => pending.has(actionKey("queue", queue.id, action));

  return (
    <div className="flex flex-wrap gap-2">
      {controls.pause && (
        <button
          type="button"
          className={CONTROL_CLASS}
          disabled={busy("pause")}
          onClick={() => {
            onQueueAction(queue, "pause");
          }}
        >
          Pause
        </button>
      )}
      {controls.resume && (
        <button
          type="button"
          className={CONTROL_CLASS}
          disabled={busy("resume")}
          onClick={() => {
            onQueueAction(queue, "resume");
          }}
        >
          Resume
        </button>
      )}
      {controls.cancel && (
        <CancelQueueControls
          confirming={confirmingCancel}
          busy={busy("cancel")}
          onConfirmChange={setConfirmingCancel}
          onCancelQueue={() => {
            onQueueAction(queue, "cancel");
          }}
        />
      )}
    </div>
  );
}

interface QueueCardProps {
  readonly queue: WorkQueueView;
  readonly levels: readonly RunLevel[];
  readonly pending: ReadonlySet<string>;
  readonly onQueueAction: (queue: WorkQueueView, action: "pause" | "resume" | "cancel") => void;
  readonly onSkip: (entry: WorkQueueEntryView) => void;
  readonly onRetry: (entry: WorkQueueEntryView, level?: string) => void;
}

export function WorkQueueCard({ queue, levels, pending, onQueueAction, onSkip, onRetry }: QueueCardProps) {
  // A retry adds an entry for the same task; show one row per task so retries are not duplicates.
  const entries = representativeWorkQueueEntries(queue.entries);
  const lanes = laneProgress(entries);
  const headingId = `work-queue-${queue.id}`;

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-4 rounded-md border border-rule p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 id={headingId} className="m-0 break-words font-display text-base font-semibold text-ink">
            {queueTitle(queue.prompt)}
          </h3>
          <span className={`${BADGE_CLASS} self-start`}>{QUEUE_STATE_LABELS[queue.state]}</span>
        </div>
        <WorkQueueHeaderControls queue={queue} pending={pending} onQueueAction={onQueueAction} />
      </div>

      {lanes.length > 0 && (
        <ul aria-label="Lane progress" className="m-0 flex list-none flex-wrap gap-2 p-0">
          {lanes.map((lane) => (
            <li key={lane.lane} className="rounded-pill bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-ink">
              {lane.label}
            </li>
          ))}
        </ul>
      )}

      {entries.length > 0 ? (
        <ol aria-label="Queue items" className="m-0 flex list-none flex-col gap-0 p-0">
          {entries.map((entry) => (
            <WorkQueueItemRow
              key={entry.id}
              entry={entry}
              levels={levels}
              pending={pending}
              onSkip={onSkip}
              onRetry={onRetry}
            />
          ))}
        </ol>
      ) : (
        <p className="m-0 text-sm text-ink-2">No tasks in this queue.</p>
      )}
    </article>
  );
}
