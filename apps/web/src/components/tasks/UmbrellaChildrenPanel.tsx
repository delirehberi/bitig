import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import type { Task, UmbrellaChildrenStatusResponse } from "@bitig/core";
import { useRealtimeEvent } from "../../hooks/useRealtime";
import { useLocationHref } from "../../routing/router";
import {
  fetchUmbrellaChildren,
  startUmbrellaReadyChildren,
  stopAllUmbrellaChildren,
  stopTaskT3Run,
  T3ApiError,
} from "../../services/t3";
import { UmbrellaProgressBadge } from "./UmbrellaProgressBadge";
import { UmbrellaBatchConfirmBox } from "./umbrella/UmbrellaBatchConfirmBox";
import { UmbrellaChildRow } from "./umbrella/UmbrellaChildRow";
import {
  applyChildRealtimePatch,
  classifyUmbrellaRealtimeEvent,
} from "./umbrella/umbrella-children-model";

export interface UmbrellaChildrenPanelProps {
  readonly task: Task;
  /** Whether the workspace umbrella index already knows this task has children. */
  readonly isUmbrella?: boolean | undefined;
  /** Whether task links, checklist mentions, or active run state suggest candidate children. */
  readonly hasCandidateChildren?: boolean | undefined;
  readonly className?: string | undefined;
}

function computeUmbrellaLoadFlags(
  isUmbrella: boolean | undefined,
  hasCandidateChildren: boolean | undefined,
) {
  const unknownBoth = isUmbrella === undefined && hasCandidateChildren === undefined;
  return {
    shouldLoad: isUmbrella === true || hasCandidateChildren === true || unknownBoth,
    strictErrors: isUmbrella === true || unknownBoth,
  };
}

function useUmbrellaStatusLoader(taskId: string, shouldLoad: boolean, strictErrors: boolean) {
  const [status, setStatus] = useState<UmbrellaChildrenStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingBatch, setConfirmingBatch] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  const load = useCallback(
    (options: { readonly quiet?: boolean | undefined } = {}): Promise<void> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      return fetchUmbrellaChildren(taskId, controller.signal).then(
        (next) => {
          if (controller.signal.aborted || !Array.isArray(next.children)) return;
          setStatus(next);
          setError(null);
          if (next.readyBatch.length === 0) setConfirmingBatch(false);
        },
        (err: unknown) => {
          if (controller.signal.aborted || options.quiet) return;
          if (err instanceof T3ApiError && strictErrors) setError(err.message);
        },
      );
    },
    [strictErrors, taskId],
  );

  useEffect(() => {
    if (!shouldLoad) return;
    void load();
    return () => {
      controllerRef.current?.abort();
    };
  }, [load, shouldLoad]);

  useRealtimeEvent((event) => {
    if (!shouldLoad) return;
    const action = classifyUmbrellaRealtimeEvent(event, taskId, status);
    if (action.patch) {
      const childPatch = action.patch;
      setStatus((prev) => applyChildRealtimePatch(prev, childPatch));
    }
    if (action.reload) void load({ quiet: true });
  });

  return { status, error, setError, confirmingBatch, setConfirmingBatch, load };
}

function useUmbrellaActions(
  taskId: string,
  load: (options?: { readonly quiet?: boolean | undefined }) => Promise<void>,
  setError: (err: string | null) => void,
  setConfirmingBatch: (value: boolean) => void,
) {
  const [isStartingBatch, setIsStartingBatch] = useState(false);
  const [stoppingTaskId, setStoppingTaskId] = useState<string | null>(null);
  const [isStoppingAll, setIsStoppingAll] = useState(false);

  async function handleConfirmStartReady() {
    setIsStartingBatch(true);
    setError(null);
    try {
      await startUmbrellaReadyChildren(taskId);
      setConfirmingBatch(false);
      await load({ quiet: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not start ready children.");
    } finally {
      setIsStartingBatch(false);
    }
  }

  async function handleStopChild(childTaskId: string) {
    setStoppingTaskId(childTaskId);
    setError(null);
    try {
      await stopTaskT3Run(childTaskId);
      await load({ quiet: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not stop child T3 session.");
    } finally {
      setStoppingTaskId(null);
    }
  }

  async function handleStopAll() {
    setIsStoppingAll(true);
    setError(null);
    try {
      await stopAllUmbrellaChildren(taskId);
      await load({ quiet: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not stop running children.");
    } finally {
      setIsStoppingAll(false);
    }
  }

  return {
    isStartingBatch,
    stoppingTaskId,
    isStoppingAll,
    anyActionBusy: isStartingBatch || isStoppingAll || stoppingTaskId !== null,
    handleConfirmStartReady,
    handleStopChild,
    handleStopAll,
  };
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
  const runTitle =
    readyCount === 0
      ? "No ready children can start right now"
      : `Preview batch of ${String(readyCount)} ready ${readyCount === 1 ? "child" : "children"}`;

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
          title={runTitle}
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
  const { status, error, setError, confirmingBatch, setConfirmingBatch, load } =
    useUmbrellaStatusLoader(task.id, shouldLoad, strictErrors);
  const actions = useUmbrellaActions(task.id, load, setError, setConfirmingBatch);

  if (!shouldLoad) return null;

  if (!status || status.children.length === 0) {
    if (!error) return null;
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

  const headingId = `umbrella-children-heading-${task.id}`;
  const hasRunning = status.children.some((child) => child.isRunning);

  return (
    <section
      aria-labelledby={headingId}
      data-testid="umbrella-children-panel"
      className={`mb-5 rounded-md border border-rule bg-paper-2/40 p-3.5 ${className}`.trim()}
    >
      <UmbrellaPanelHeader
        headingId={headingId}
        status={status}
        hasRunning={hasRunning}
        anyActionBusy={actions.anyActionBusy}
        isStoppingAll={actions.isStoppingAll}
        onToggleConfirm={() => {
          setConfirmingBatch((prev) => !prev);
        }}
        onStopAll={() => {
          void actions.handleStopAll();
        }}
      />

      {error && (
        <div role="alert" className="mb-3 rounded border border-danger/30 bg-danger-soft px-2.5 py-2 text-xs font-medium text-danger">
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
    </section>
  );
}
