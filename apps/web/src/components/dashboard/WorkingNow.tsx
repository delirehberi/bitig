import { useState } from "react";
import { Loader, RefreshCw } from "lucide-react";
import type { Project, T3RunsLiveHostError, Task } from "@bitig/core";
import { useLocationHref } from "../../routing/router";
import type { ResolvedProjectActiveSession } from "../projects/activeSessions";
import { WorkingNowRow } from "./WorkingNowRow";

interface WorkingNowProps {
  /** Active sessions (`queued`, `working`, or `waiting_subagent`), already ordered. */
  readonly sessions: readonly ResolvedProjectActiveSession[];
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
  readonly now: Date;
  readonly isLoading?: boolean | undefined;
  /** A failed load of T3 sessions; the list may be stale or empty because of it. */
  readonly error?: string | null | undefined;
  /** Hosts that could not be read on the last load; their sessions are shown as stale (#BIT-218). */
  readonly hostErrors?: readonly T3RunsLiveHostError[] | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onDispatchQueuedRun?: ((taskId: string) => Promise<void>) | undefined;
  readonly onCancelQueuedRun?: ((taskId: string) => Promise<void>) | undefined;
  /** Stops a thread that looks stuck; offered only on possibly stuck working sessions. */
  readonly onStopRun?: ((taskId: string) => Promise<void>) | undefined;
}

interface WorkingNowAlertsProps {
  readonly error: string | null | undefined;
  readonly hostErrors: readonly T3RunsLiveHostError[];
  readonly onRetry: (() => void) | undefined;
}

function WorkingNowAlerts({ error, hostErrors, onRetry }: WorkingNowAlertsProps) {
  return (
    <>
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger/40 bg-danger-soft p-3 text-sm text-danger"
        >
          <span>Could not load T3 sessions: {error}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 font-semibold hover:underline focus-visible:outline-focus"
            >
              <RefreshCw size={12} aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      )}

      {hostErrors.map((hostError) => (
        <div
          key={hostError.hostId}
          role="alert"
          className="rounded-md border border-danger/40 bg-danger-soft p-3 text-sm text-danger"
        >
          <span>
            A T3 host could not be read: {hostError.message}. Its sessions below are the last known state and are marked
            stale.
          </span>
        </div>
      ))}
    </>
  );
}

function useQueuedTaskRunner() {
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [actionErrors, setActionErrors] = useState<Record<string, string | undefined>>({});

  async function runQueuedAction(taskId: string, action: (id: string) => Promise<void>) {
    setBusyTaskId(taskId);
    setActionErrors((prev) => ({ ...prev, [taskId]: undefined }));
    try {
      await action(taskId);
    } catch (err) {
      setActionErrors((prev) => ({
        ...prev,
        [taskId]: err instanceof Error ? err.message : "Action failed",
      }));
    } finally {
      setBusyTaskId(null);
    }
  }

  return {
    busyTaskId,
    actionErrors,
    onRunAction: (id: string, action: (taskId: string) => Promise<void>) => void runQueuedAction(id, action),
  };
}

/** Every T3 thread an agent is working on, across projects. */
export function WorkingNow(props: WorkingNowProps) {
  const { sessions, projects, tasks, now, isLoading = false, error, hostErrors = [] } = props;
  const locationHref = useLocationHref();
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  const runner = useQueuedTaskRunner();
  const showEmpty = sessions.length === 0 && !error && hostErrors.length === 0;

  return (
    <section
      aria-labelledby="working-now-heading"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <div className="flex items-center gap-2">
        <Loader size={18} className="text-ink-3" aria-hidden="true" />
        <h2 id="working-now-heading" className="m-0 font-display text-lg font-semibold text-ink">
          Agents working now
        </h2>
        <span className="rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs font-semibold text-ink-2">
          {sessions.length}
        </span>
      </div>

      <WorkingNowAlerts error={error} hostErrors={hostErrors} onRetry={props.onRetry} />

      {showEmpty && (
        <p className="m-0 rounded-md border border-dashed border-rule bg-paper-2 p-4 text-sm text-ink-3">
          {isLoading ? "Checking T3 sessions…" : "No agent is working right now."}
        </p>
      )}

      {sessions.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Agents working now">
          {sessions.map((session) => (
            <WorkingNowRow
              key={session.threadId}
              session={session}
              projectsById={projectsById}
              tasksById={tasksById}
              now={now}
              locationHref={locationHref}
              busyTaskId={runner.busyTaskId}
              actionErrors={runner.actionErrors}
              onRunAction={runner.onRunAction}
              onDispatchQueuedRun={props.onDispatchQueuedRun}
              onCancelQueuedRun={props.onCancelQueuedRun}
              onStopRun={props.onStopRun}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
