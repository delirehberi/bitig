import { ExternalLink, Play, Square } from "lucide-react";
import type { Task } from "@bitig/core";
import type { ResolvedProjectActiveSession } from "../projects/activeSessions";
import { ChecklistProgressBadge } from "../tasks/Checklist";

const DANGER_ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-danger/40 bg-paper px-2 py-1 text-2xs font-semibold text-danger transition-colors hover:bg-danger-soft focus-visible:outline-focus disabled:opacity-50";

interface QueuedRunButtonsProps {
  readonly taskId: string;
  readonly isBusy: boolean;
  readonly onRunAction: (taskId: string, action: (id: string) => Promise<void>) => void;
  readonly onDispatch: ((taskId: string) => Promise<void>) | undefined;
  readonly onCancel: ((taskId: string) => Promise<void>) | undefined;
}

function QueuedRunButtons({ taskId, isBusy, onRunAction, onDispatch, onCancel }: QueuedRunButtonsProps) {
  return (
    <>
      {onDispatch && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            onRunAction(taskId, onDispatch);
          }}
          className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-paper px-2 py-1 text-2xs font-semibold text-accent-ink transition-colors hover:bg-accent-soft focus-visible:outline-focus disabled:opacity-50"
        >
          <Play size={11} aria-hidden="true" />
          <span>Dispatch now</span>
        </button>
      )}
      {onCancel && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            onRunAction(taskId, onCancel);
          }}
          className={DANGER_ACTION_CLASS}
        >
          <Square size={11} aria-hidden="true" />
          <span>Cancel queued run</span>
        </button>
      )}
    </>
  );
}

interface WorkingSessionActionsProps {
  readonly session: ResolvedProjectActiveSession;
  readonly checklist: Task["checklist"];
  readonly possiblyStuck: boolean;
  readonly isTaskBusy: boolean;
  readonly label: string;
  readonly onRunAction: (taskId: string, action: (id: string) => Promise<void>) => void;
  readonly onDispatchQueuedRun: ((taskId: string) => Promise<void>) | undefined;
  readonly onCancelQueuedRun: ((taskId: string) => Promise<void>) | undefined;
  readonly onStopRun: ((taskId: string) => Promise<void>) | undefined;
}

export function WorkingSessionActions(props: WorkingSessionActionsProps) {
  const { session, checklist, possiblyStuck, isTaskBusy, label, onRunAction, onStopRun } = props;
  const taskId = session.taskId;
  const canStop = possiblyStuck && taskId !== undefined && onStopRun !== undefined;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <ChecklistProgressBadge checklist={checklist} />
      {session.state === "queued" && taskId !== undefined && (
        <QueuedRunButtons
          taskId={taskId}
          isBusy={isTaskBusy}
          onRunAction={onRunAction}
          onDispatch={props.onDispatchQueuedRun}
          onCancel={props.onCancelQueuedRun}
        />
      )}
      {canStop && (
        <button
          type="button"
          disabled={isTaskBusy}
          onClick={() => {
            onRunAction(taskId, onStopRun);
          }}
          className={DANGER_ACTION_CLASS}
        >
          <Square size={11} aria-hidden="true" />
          <span>Stop</span>
        </button>
      )}
      {session.link && (
        <a
          href={session.link}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${label} in T3`}
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus"
        >
          <ExternalLink size={12} aria-hidden="true" />
          <span>Open thread</span>
        </a>
      )}
    </div>
  );
}
