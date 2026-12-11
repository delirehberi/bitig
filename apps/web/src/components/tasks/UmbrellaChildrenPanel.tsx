import type { Dispatch, SetStateAction } from "react";
import type { Task, UmbrellaChildrenStatusResponse } from "@bitig/core";
import { useLocationHref } from "../../routing/router";
import { UmbrellaProgressBadge } from "./UmbrellaProgressBadge";
import { UmbrellaBatchConfirmBox } from "./umbrella/UmbrellaBatchConfirmBox";
import { UmbrellaChildRow } from "./umbrella/UmbrellaChildRow";
import { UmbrellaPanelActions } from "./umbrella/UmbrellaPanelActions";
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

interface UmbrellaPanelHeaderProps {
  readonly headingId: string;
  readonly status: UmbrellaChildrenStatusResponse;
  readonly hasRunning: boolean;
  readonly anyActionBusy: boolean;
  readonly isStoppingAll: boolean;
  readonly isSyncingFromBase: boolean;
  readonly onToggleConfirm: () => void;
  readonly onStopAll: () => void;
  readonly onSyncFromBase: () => void;
}

function UmbrellaPanelHeader(props: UmbrellaPanelHeaderProps) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={props.headingId} className="m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          Children
        </h3>
        <UmbrellaProgressBadge progress={props.status.progress} />
      </div>
      <UmbrellaPanelActions {...props} />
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

interface UmbrellaStatusPanelProps {
  readonly task: Task;
  readonly status: UmbrellaChildrenStatusResponse;
  readonly error: string | null;
  readonly confirmingBatch: boolean;
  readonly setConfirmingBatch: Dispatch<SetStateAction<boolean>>;
  readonly actions: UmbrellaActions;
  readonly locationHref: string;
  readonly className: string;
}

function UmbrellaStatusPanel(props: UmbrellaStatusPanelProps) {
  const { task, status, actions, setConfirmingBatch, className } = props;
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
        isSyncingFromBase={actions.isSyncingFromBase}
        onToggleConfirm={() => {
          setConfirmingBatch((prev) => !prev);
        }}
        onStopAll={() => {
          void actions.handleStopAll();
        }}
        onSyncFromBase={() => {
          void actions.handleSyncFromBase();
        }}
      />
      <UmbrellaStatusNotices {...props} />
      <UmbrellaChildList status={status} locationHref={props.locationHref} actions={actions} />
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
