import { useMemo, useState } from "react";
import { representativeWorkQueueEntries, type RunLevel, type WorkStallAction } from "@bitig/core";
import type { WorkQueueEntryView, WorkQueueView } from "../../services/work-queue";
import type { WorkStallView } from "../../services/work-stalls";
import { StalledBadge, StalledNote } from "../tasks/StalledStatus";
import { WorkQueueItemRow } from "./WorkQueueItemRow";
import { laneProgress, QUEUE_STATE_LABELS, queueControls, queueTitle } from "./work-queue-model";

const CONTROL_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-50 focus-visible:outline-focus sm:min-h-0 sm:py-1 sm:text-2xs";
const DANGER_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-danger transition-colors hover:bg-paper-3 disabled:opacity-50 focus-visible:outline-focus sm:min-h-0 sm:py-1 sm:text-2xs";
const BADGE_CLASS = "rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs font-semibold text-ink-2";

function queueActionKey(id: string, action: string): string {
  return `queue:${id}:${action}`;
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
  const busy = (action: string) => pending.has(queueActionKey(queue.id, action));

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

interface QueueCardStallProps {
  readonly queueStall: WorkStallView | undefined;
  readonly stallForEntry: (entry: WorkQueueEntryView) => WorkStallView | undefined;
  readonly busyStallId: string | null;
  readonly canActOnStall: boolean;
  readonly stalledOnly: boolean;
  readonly onStallAction: (stallId: string, action: WorkStallAction) => void;
}

interface QueueCardProps {
  readonly queue: WorkQueueView;
  readonly levels: readonly RunLevel[];
  readonly pending: ReadonlySet<string>;
  readonly stallProps: QueueCardStallProps;
  readonly onQueueAction: (queue: WorkQueueView, action: "pause" | "resume" | "cancel") => void;
  readonly onSkip: (entry: WorkQueueEntryView) => void;
  readonly onRetry: (entry: WorkQueueEntryView, level?: string) => void;
}

function buildEntryCodeMap(entries: readonly WorkQueueEntryView[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of entries) {
    if (entry.taskCode) map.set(entry.taskId, entry.taskCode);
  }
  return map;
}

function QueueCardHeader({
  queue,
  headingId,
  queueStall,
  pending,
  onQueueAction,
}: {
  readonly queue: WorkQueueView;
  readonly headingId: string;
  readonly queueStall: WorkStallView | undefined;
  readonly pending: ReadonlySet<string>;
  readonly onQueueAction: (queue: WorkQueueView, action: "pause" | "resume" | "cancel") => void;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={headingId} className="m-0 break-words font-display text-base font-semibold text-ink">
          {queueTitle(queue.prompt)}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <span className={BADGE_CLASS}>{QUEUE_STATE_LABELS[queue.state]}</span>
          {queueStall && <StalledBadge reason={queueStall.reason} />}
        </div>
      </div>
      <WorkQueueHeaderControls queue={queue} pending={pending} onQueueAction={onQueueAction} />
    </div>
  );
}

function WorkQueueEntriesList({
  entries,
  levels,
  pending,
  taskCodeById,
  stallProps,
  onSkip,
  onRetry,
}: {
  readonly entries: readonly WorkQueueEntryView[];
  readonly levels: readonly RunLevel[];
  readonly pending: ReadonlySet<string>;
  readonly taskCodeById: ReadonlyMap<string, string>;
  readonly stallProps: QueueCardStallProps;
  readonly onSkip: (entry: WorkQueueEntryView) => void;
  readonly onRetry: (entry: WorkQueueEntryView, level?: string) => void;
}) {
  if (entries.length === 0) return <p className="m-0 text-sm text-ink-2">No tasks in this queue.</p>;
  return (
    <ol aria-label="Queue items" className="m-0 flex list-none flex-col gap-0 p-0">
      {entries.map((entry) => {
        const entryStall = stallProps.stallForEntry(entry);
        return (
          <WorkQueueItemRow
            key={entry.id}
            entry={entry}
            levels={levels}
            pending={pending}
            taskCodeById={taskCodeById}
            stall={entryStall}
            stallBusy={entryStall?.id === stallProps.busyStallId}
            canActOnStall={stallProps.canActOnStall}
            onSkip={onSkip}
            onRetry={onRetry}
            onStallAction={stallProps.onStallAction}
          />
        );
      })}
    </ol>
  );
}

function selectVisibleEntries(
  allEntries: readonly WorkQueueEntryView[],
  stalledOnly: boolean,
  stallForEntry: QueueCardStallProps["stallForEntry"],
): readonly WorkQueueEntryView[] {
  if (!stalledOnly) return allEntries;
  const stalled = allEntries.filter((entry) => stallForEntry(entry) !== undefined);
  return stalled.length > 0 ? stalled : allEntries;
}

export function WorkQueueCard({ queue, levels, pending, stallProps, onQueueAction, onSkip, onRetry }: QueueCardProps) {
  // A retry adds an entry for the same task; show one row per task so retries are not duplicates.
  const allEntries = representativeWorkQueueEntries(queue.entries);
  const lanes = laneProgress(allEntries);
  const headingId = `work-queue-${queue.id}`;
  const { queueStall, stallForEntry, busyStallId, canActOnStall, stalledOnly, onStallAction } = stallProps;
  const visibleEntries = selectVisibleEntries(allEntries, stalledOnly, stallForEntry);
  const taskCodeById = useMemo(() => buildEntryCodeMap(queue.entries), [queue.entries]);

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-4 rounded-md border border-rule p-4">
      <QueueCardHeader
        queue={queue}
        headingId={headingId}
        queueStall={queueStall}
        pending={pending}
        onQueueAction={onQueueAction}
      />
      {queueStall && (
        <StalledNote
          stall={queueStall}
          busy={busyStallId === queueStall.id}
          canAct={canActOnStall}
          onAction={onStallAction}
        />
      )}
      {lanes.length > 0 && (
        <ul aria-label="Lane progress" className="m-0 flex list-none flex-wrap gap-2 p-0">
          {lanes.map((lane) => (
            <li key={lane.lane} className="rounded-pill bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-ink">
              {lane.label}
            </li>
          ))}
        </ul>
      )}
      <WorkQueueEntriesList
        entries={visibleEntries}
        levels={levels}
        pending={pending}
        taskCodeById={taskCodeById}
        stallProps={stallProps}
        onSkip={onSkip}
        onRetry={onRetry}
      />
    </article>
  );
}
