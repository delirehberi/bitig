import { GitBranchPlus, Play, Square } from "lucide-react";
import type { UmbrellaChildrenStatusResponse } from "@bitig/core";

function readyBatchTitle(readyCount: number): string {
  if (readyCount === 0) return "No ready children can start right now";
  const noun = readyCount === 1 ? "child" : "children";
  return `Preview batch of ${String(readyCount)} ready ${noun}`;
}

const BTN =
  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus";

export interface UmbrellaPanelActionsProps {
  readonly status: UmbrellaChildrenStatusResponse;
  readonly hasRunning: boolean;
  readonly anyActionBusy: boolean;
  readonly isStoppingAll: boolean;
  readonly isSyncingFromBase: boolean;
  readonly onToggleConfirm: () => void;
  readonly onStopAll: () => void;
  readonly onSyncFromBase: () => void;
}

export function UmbrellaPanelActions(props: UmbrellaPanelActionsProps) {
  const { status, hasRunning, anyActionBusy, isStoppingAll, isSyncingFromBase } = props;
  const readyCount = status.readyBatch.length;
  const canSync = status.launchReadiness.ready;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        disabled={!canSync || anyActionBusy}
        title={
          canSync
            ? "Merge the base branch into this umbrella's integration branch"
            : (status.launchReadiness.reason ?? "Umbrella is not ready to sync from base")
        }
        onClick={props.onSyncFromBase}
        className={`${BTN} border border-rule bg-paper text-ink`}
      >
        <GitBranchPlus size={12} aria-hidden="true" />
        <span>{isSyncingFromBase ? "Syncing…" : "Sync from base"}</span>
      </button>
      <button
        type="button"
        disabled={readyCount === 0 || anyActionBusy}
        title={readyBatchTitle(readyCount)}
        onClick={props.onToggleConfirm}
        className={`${BTN} bg-accent text-paper`}
      >
        <Play size={12} aria-hidden="true" />
        <span>Run ready children</span>
        {readyCount > 0 && (
          <span className="rounded-pill bg-paper/20 px-1.5 py-0.2 font-mono text-2xs">{readyCount}</span>
        )}
      </button>
      {hasRunning && (
        <button
          type="button"
          disabled={anyActionBusy}
          onClick={props.onStopAll}
          className={`${BTN} border border-danger/30 bg-danger-soft text-danger`}
        >
          <Square size={11} aria-hidden="true" />
          <span>{isStoppingAll ? "Stopping…" : "Stop all"}</span>
        </button>
      )}
    </div>
  );
}
