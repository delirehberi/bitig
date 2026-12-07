import { AlertTriangle, Gauge, Play } from "lucide-react";
import type { UmbrellaChildrenStatusResponse } from "@bitig/core";
import { formatTierAndModel } from "./umbrella-children-model";

type ReadyBatchItem = UmbrellaChildrenStatusResponse["readyBatch"][number];

function ReadyBatchRow({ item }: { readonly item: ReadyBatchItem }) {
  const { tier, modelSummary } = formatTierAndModel(item);
  const touchesLabel = item.touches && item.touches.length > 0 ? item.touches.join(", ") : undefined;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded border border-rule bg-paper-2/60 px-2.5 py-1.5 text-xs">
      <div className="flex min-w-0 items-center gap-1.5">
        {item.code && (
          <span className="shrink-0 font-mono text-2xs font-semibold text-ink-2">{item.code}</span>
        )}
        <span className="truncate font-medium text-ink">{item.title}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-2">
        {tier && (
          <span className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper px-2 py-0.5 font-semibold text-ink-2">
            <Gauge size={10} aria-hidden="true" />
            <span>{tier}</span>
          </span>
        )}
        {modelSummary && <span className="font-mono text-ink-3">{modelSummary}</span>}
        {touchesLabel && (
          <span
            title={`Touches: ${touchesLabel}`}
            className="max-w-[200px] truncate rounded border border-rule bg-paper px-1.5 py-0.5 font-mono text-ink-3"
          >
            {touchesLabel}
          </span>
        )}
      </div>
    </li>
  );
}

interface UmbrellaBatchConfirmBoxProps {
  readonly status: UmbrellaChildrenStatusResponse;
  readonly isStartingBatch: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function UmbrellaBatchConfirmBox({
  status,
  isStartingBatch,
  onCancel,
  onConfirm,
}: UmbrellaBatchConfirmBoxProps) {
  const readyCount = status.readyBatch.length;
  const childNoun = readyCount === 1 ? "child" : "children";
  const readinessWarning = !status.launchReadiness.ready ? status.launchReadiness.reason : undefined;

  return (
    <div
      data-testid="umbrella-batch-confirm"
      className="mb-3 rounded-md border border-accent/30 bg-paper p-3 shadow-xs"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <strong className="text-xs font-semibold text-ink">
          Start {readyCount} ready {childNoun} (parallel cap {status.maxParallelChildren})
        </strong>
        <span className="text-2xs text-ink-3">Branches from the umbrella worktree</span>
      </div>

      {readinessWarning && (
        <div
          role="alert"
          className="mb-2.5 flex items-start gap-1.5 rounded border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-2xs font-medium text-danger"
        >
          <AlertTriangle size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{readinessWarning}</span>
        </div>
      )}

      <ul className="m-0 mb-3 flex list-none flex-col gap-1.5 p-0">
        {status.readyBatch.map((batchItem) => (
          <ReadyBatchRow key={batchItem.taskId} item={batchItem} />
        ))}
      </ul>

      <BatchConfirmActions
        readyCount={readyCount}
        childNoun={childNoun}
        canStart={status.launchReadiness.ready}
        isStartingBatch={isStartingBatch}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    </div>
  );
}

interface BatchConfirmActionsProps {
  readonly readyCount: number;
  readonly childNoun: string;
  readonly canStart: boolean;
  readonly isStartingBatch: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

function BatchConfirmActions({
  readyCount,
  childNoun,
  canStart,
  isStartingBatch,
  onCancel,
  onConfirm,
}: BatchConfirmActionsProps) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <button
        type="button"
        disabled={isStartingBatch}
        onClick={onCancel}
        className="rounded-md border border-rule bg-paper-2 px-2.5 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:opacity-50 focus-visible:outline-focus"
      >
        Cancel
      </button>
      <button
        type="button"
        disabled={!canStart || isStartingBatch}
        onClick={onConfirm}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus"
      >
        <Play size={11} aria-hidden="true" />
        <span>
          {isStartingBatch ? "Starting…" : `Start ${String(readyCount)} ${childNoun}`}
        </span>
      </button>
    </div>
  );
}
