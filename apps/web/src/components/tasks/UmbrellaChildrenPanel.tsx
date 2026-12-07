import type { Dispatch, SetStateAction } from "react";
import { Play, Square } from "lucide-react";
import type { Task, UmbrellaChildrenStatusResponse } from "@bitig/core";
import { useLocationHref } from "../../routing/router";
import { UmbrellaProgressBadge } from "./UmbrellaProgressBadge";
import { UmbrellaBatchConfirmBox } from "./umbrella/UmbrellaBatchConfirmBox";
import { UmbrellaChildRow } from "./umbrella/UmbrellaChildRow";
import { useUmbrellaActions, type UmbrellaActions } from "./umbrella/use-umbrella-actions";
import { useUmbrellaStatusLoader } from "./umbrella/use-umbrella-status-loader";

export interface UmbrellaChildrenPanelProps {
  readonly task: Task;
  /** Whether the workspace umbrella index already knows this task has children. */
  readonly isUmbrella?: boolean | undefined;
  /** Whether task links, checklist mentions, or active run state suggest candidate children. */
  readonly hasCandidateChildren?: boolean | undefined;
  readonly className?: string | undefined;
}

function computeUmbrellaLoadFlags(isUmbrella: boolean | undefined, hasCandidateChildren: boolean | undefined) {
  const unknownBoth = isUmbrella === undefined && hasCandidateChildren === undefined;
  return {
    shouldLoad: isUmbrella === true || hasCandidateChildren === true || unknownBoth,
    strictErrors: isUmbrella === true || unknownBoth,
  };
}

function readyBatchTitle(readyCount: number): string {
  if (readyCount === 0) return "No ready children can start right now";
  const noun = readyCount === 1 ? "child" : "children";
  return `Preview batch of ${String(readyCount)} ready ${noun}`;
}

interface UmbrellaPanelHeaderProps {
  readonly headingId: string;
  readonly status: UmbrellaChildrenStatusResponse;
  readonly hasRunning: boolean;
  readonly anyActionBusy: boolean;
  readonly isStoppingAll: boolean;
  readonly onToggleConfirm: () => void;
  readonly onStopAll: () => void;
}

function UmbrellaPanelHeader({
  headingId,
  status,
  hasRunning,
  anyActionBusy,
  isStoppingAll,
  onToggleConfirm,
  onStopAll,
}: UmbrellaPanelHeaderProps) {
  const readyCount = status.readyBatch.length;

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={headingId} className="m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          Children
        </h3>
        <UmbrellaProgressBadge progress={status.progress} />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={readyCount === 0 || anyActionBusy}
          title={readyBatchTitle(readyCount)}
          onClick={onToggleConfirm}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus"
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
            onClick={onStopAll}
            className="inline-flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1 text-xs font-semibold text-danger transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus"
          >
            <Square size={11} aria-hidden="true" />
            <span>{isStoppingAll ? "Stopping…" : "Stop all"}</span>
          </button>
        )}
      </div>
    </div>
  );
}

function UmbrellaErrorPanel({ className, error }: { readonly className: string; readonly error: string }) {
  return (
    <section
      aria-label="Children"
      data-testid="umbrella-children-panel"
      className={`mb-5 rounded-md border border-rule bg-paper-2/50 p-3.5 ${className}`.trim()}
    >
      <div role="alert" className="rounded border border-danger/30 bg-danger-soft px-2.5 py-2 text-xs text-danger">
        {error}
      </div>
    </section>
  );
}

function UmbrellaChildList({
  status,
  locationHref,
  actions,
}: {
  readonly status: UmbrellaChildrenStatusResponse;
  readonly locationHref: string;
  readonly actions: UmbrellaActions;
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {status.children.map((child) => (
        <UmbrellaChildRow
          key={child.taskId}
          child={child}
          locationHref={locationHref}
          anyActionBusy={actions.anyActionBusy}
          isStoppingThis={actions.stoppingTaskId === child.taskId}
          onStopChild={(childTaskId) => {
            void actions.handleStopChild(childTaskId);
          }}
        />
      ))}
    </ul>
  );
}

function UmbrellaStatusNotices({
  status,
  error,
  confirmingBatch,
  setConfirmingBatch,
  actions,
}: {
  readonly status: UmbrellaChildrenStatusResponse;
  readonly error: string | null;
  readonly confirmingBatch: boolean;
  readonly setConfirmingBatch: Dispatch<SetStateAction<boolean>>;
  readonly actions: UmbrellaActions;
}) {
  return (
    <>
      {error && (
        <div
          role="alert"
          className="mb-3 rounded border border-danger/30 bg-danger-soft px-2.5 py-2 text-xs font-medium text-danger"
        >
          {error}
        </div>
      )}

      {confirmingBatch && status.readyBatch.length > 0 && (
        <UmbrellaBatchConfirmBox
          status={status}
          isStartingBatch={actions.isStartingBatch}
          onCancel={() => {
            setConfirmingBatch(false);
          }}
          onConfirm={() => {
            void actions.handleConfirmStartReady();
          }}
        />
      )}
    </>
  );
}

function UmbrellaStatusPanel({
  task,
  status,
  error,
  confirmingBatch,
  setConfirmingBatch,
  actions,
  locationHref,
  className,
}: {
  readonly task: Task;
  readonly status: UmbrellaChildrenStatusResponse;
  readonly error: string | null;
  readonly confirmingBatch: boolean;
  readonly setConfirmingBatch: Dispatch<SetStateAction<boolean>>;
  readonly actions: UmbrellaActions;
  readonly locationHref: string;
  readonly className: string;
}) {
  const headingId = `umbrella-children-heading-${task.id}`;

  return (
    <section
      aria-labelledby={headingId}
      data-testid="umbrella-children-panel"
      className={`mb-5 rounded-md border border-rule bg-paper-2/40 p-3.5 ${className}`.trim()}
    >
      <UmbrellaPanelHeader
        headingId={headingId}
        status={status}
        hasRunning={status.children.some((child) => child.isRunning)}
        anyActionBusy={actions.anyActionBusy}
        isStoppingAll={actions.isStoppingAll}
        onToggleConfirm={() => {
          setConfirmingBatch((prev) => !prev);
        }}
        onStopAll={() => {
          void actions.handleStopAll();
        }}
      />

      <UmbrellaStatusNotices
        status={status}
        error={error}
        confirmingBatch={confirmingBatch}
        setConfirmingBatch={setConfirmingBatch}
        actions={actions}
      />

      <UmbrellaChildList status={status} locationHref={locationHref} actions={actions} />
    </section>
  );
}

/**
 * Umbrella task Children panel (#BIT-191): lists each child task with state, tier & model,
 * branch, diff stat, merge state, and waiting skip reason, plus batch confirmation for
 * "Run ready children" and per-child / batch stop controls.
 */
export function UmbrellaChildrenPanel({
  task,
  isUmbrella,
  hasCandidateChildren,
  className = "",
}: UmbrellaChildrenPanelProps) {
  const locationHref = useLocationHref();
  const { shouldLoad, strictErrors } = computeUmbrellaLoadFlags(isUmbrella, hasCandidateChildren);
  const { status, error, setError, confirmingBatch, setConfirmingBatch, load } = useUmbrellaStatusLoader(
    task.id,
    shouldLoad,
    strictErrors,
  );
  const actions = useUmbrellaActions(task.id, load, setError, setConfirmingBatch);

  if (!shouldLoad) return null;

  if (!status || status.children.length === 0) {
    if (!error) return null;
    return <UmbrellaErrorPanel className={className} error={error} />;
  }

  return (
    <UmbrellaStatusPanel
      task={task}
      status={status}
      error={error}
      confirmingBatch={confirmingBatch}
      setConfirmingBatch={setConfirmingBatch}
      actions={actions}
      locationHref={locationHref}
      className={className}
    />
  );
}
