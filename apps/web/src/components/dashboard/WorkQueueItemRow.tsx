import type { RunLevel, WorkStallAction } from "@bitig/core";
import { formatWaitingReason, type TaskCodeLookup } from "../../domain/waiting-reason";
import { Link } from "../../routing/Link";
import { taskHref } from "../../routing/router";
import type { WorkQueueEntryView } from "../../services/work-queue";
import type { WorkStallView } from "../../services/work-stalls";
import { StalledActionButtons, StalledBadge } from "../tasks/StalledStatus";
import { canRetryEntry, canSkipEntry, ENTRY_STATE_LABELS, nextLevelUp } from "./work-queue-model";

const CONTROL_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-50 focus-visible:outline-focus sm:min-h-0 sm:py-1 sm:text-2xs";
const BADGE_CLASS = "rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs font-semibold text-ink-2";

function itemActionKey(id: string, action: string): string {
  return `item:${id}:${action}`;
}

interface ItemActionsProps {
  readonly entry: WorkQueueEntryView;
  readonly higher: RunLevel | null;
  readonly pending: ReadonlySet<string>;
  readonly hideSkip: boolean;
  readonly onSkip: (entry: WorkQueueEntryView) => void;
  readonly onRetry: (entry: WorkQueueEntryView, level?: string) => void;
}

function WorkQueueItemActions({ entry, higher, pending, hideSkip, onSkip, onRetry }: ItemActionsProps) {
  const skippable = !hideSkip && canSkipEntry(entry.state);
  const retryable = canRetryEntry(entry.state);
  if (!skippable && !retryable) return null;

  const skipBusy = pending.has(itemActionKey(entry.id, "skip"));
  const retryBusy = pending.has(itemActionKey(entry.id, "retry"));
  const levelUpTitle = higher ? `Run on ${higher.label}` : "The task is already on the highest run level";

  return (
    <>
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
    </>
  );
}

export interface WorkQueueItemRowProps {
  readonly entry: WorkQueueEntryView;
  readonly levels: readonly RunLevel[];
  readonly pending: ReadonlySet<string>;
  readonly taskCodeById: TaskCodeLookup;
  readonly stall: WorkStallView | undefined;
  readonly stallBusy: boolean;
  readonly canActOnStall: boolean;
  readonly onSkip: (entry: WorkQueueEntryView) => void;
  readonly onRetry: (entry: WorkQueueEntryView, level?: string) => void;
  readonly onStallAction: (stallId: string, action: WorkStallAction) => void;
}

function WorkQueueItemStatusLine({
  entry,
  stall,
  waitingText,
}: {
  readonly entry: WorkQueueEntryView;
  readonly stall: WorkStallView | undefined;
  readonly waitingText: string | null;
}) {
  const showWaiting = waitingText !== null && waitingText !== stall?.reason;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
      <span className={BADGE_CLASS}>{ENTRY_STATE_LABELS[entry.state]}</span>
      {stall && <StalledBadge reason={stall.reason} />}
      {stall && <span className="break-words font-medium text-danger">{stall.reason}</span>}
      {showWaiting && <span className="break-words">{waitingText}</span>}
      {entry.umbrellaTaskId && (
        <Link href={taskHref(entry.umbrellaTaskId)} className="font-semibold text-accent-ink hover:underline">
          Lane umbrella
        </Link>
      )}
    </div>
  );
}

export function WorkQueueItemRow(props: WorkQueueItemRowProps) {
  const { entry, levels, pending, taskCodeById, stall, stallBusy, canActOnStall, onSkip, onRetry, onStallAction } =
    props;
  const taskRef = entry.taskCode ?? entry.taskId;
  const higher = nextLevelUp(levels, entry.resolvedSelection);
  const waitingText = formatWaitingReason(entry.waitingReason, taskCodeById);
  const hideSkip = Boolean(stall && canActOnStall && stall.actions.includes("skip"));

  return (
    <li className="flex flex-col gap-2 border-t border-rule pt-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={taskHref(taskRef)} className="font-mono text-sm font-semibold text-accent-ink hover:underline">
            {taskRef}
          </Link>
          {entry.taskTitle && <span className="min-w-0 break-words text-sm text-ink">{entry.taskTitle}</span>}
        </div>
        <WorkQueueItemStatusLine entry={entry} stall={stall} waitingText={waitingText} />
      </div>
      <div className="flex flex-wrap gap-2">
        {stall && (
          <StalledActionButtons stall={stall} busy={stallBusy} canAct={canActOnStall} onAction={onStallAction} />
        )}
        <WorkQueueItemActions
          entry={entry}
          higher={higher}
          pending={pending}
          hideSkip={hideSkip}
          onSkip={onSkip}
          onRetry={onRetry}
        />
      </div>
    </li>
  );
}
