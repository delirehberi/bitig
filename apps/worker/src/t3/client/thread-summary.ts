import {
  isPullRequestWatchBackgroundTaskId,
  type T3PendingBackgroundTask,
  type T3RunSummary,
  type T3RunUsageReadout,
  type T3ThreadSummary,
} from "@bitig/core";
import {
  firstTextField,
  isRecord,
  omitUndefined,
  parseItems,
  positionOrUndefined,
  runIdOrUndefined,
} from "../records";

function parsePendingBackgroundTask(item: unknown): T3PendingBackgroundTask | undefined {
  const record = typeof item === "string" ? { taskId: item } : item;
  if (!isRecord(record)) return undefined;
  const taskId = firstTextField(record, "taskId", "id");
  if (!taskId || isPullRequestWatchBackgroundTaskId(taskId)) return undefined;
  return {
    taskId,
    ...omitUndefined({
      kind: firstTextField(record, "kind"),
      description: firstTextField(record, "description"),
      awaited: typeof record.awaited === "boolean" ? record.awaited : undefined,
    }),
  };
}

/**
 * Parses T3's `pendingBackgroundTasks` array, returning `undefined` when the field is absent or
 * malformed so callers can tell whether T3 reported it (#BIT-280). Drops synthetic PR-watch
 * entries (`pull-request-watch:…`) that should not keep a run in `working`.
 */
export function parsePendingBackgroundTasks(raw: unknown): T3PendingBackgroundTask[] | undefined {
  return Array.isArray(raw) ? parseItems(raw, parsePendingBackgroundTask) : undefined;
}

export function parseThreadSummary(
  rawThread: unknown,
  fallbackPendingBackgroundTasks?: unknown,
): T3ThreadSummary | undefined {
  if (!isRecord(rawThread)) return undefined;
  const { status, pendingRequestCount, activeRunId, itemCount, pendingBackgroundTasks } = rawThread;
  return omitUndefined({
    status: typeof status === "string" ? status : undefined,
    pendingRequestCount: typeof pendingRequestCount === "number" ? pendingRequestCount : undefined,
    activeRunId: runIdOrUndefined(activeRunId),
    itemCount: positionOrUndefined(itemCount),
    pendingBackgroundTasks:
      parsePendingBackgroundTasks(pendingBackgroundTasks) ??
      parsePendingBackgroundTasks(fallbackPendingBackgroundTasks),
  });
}

export function parseRecentRuns(rawRuns: unknown): T3RunSummary[] {
  const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
  return parseItems(rawRuns, (run) =>
    isRecord(run)
      ? omitUndefined({
          status: text(run.status),
          state: text(run.state),
          startedAt: text(run.startedAt),
          completedAt: text(run.completedAt),
        })
      : undefined,
  );
}

/**
 * Builds the timing readout for a run (#BIT-163). Elapsed time comes from T3's own start and completion
 * timestamps and is only reported once the run has completed.
 */
export function readRunUsageReadout(run: T3RunSummary | undefined): T3RunUsageReadout | undefined {
  if (!run?.completedAt) return undefined;
  const startedMs = Date.parse(run.startedAt ?? "");
  const completedMs = Date.parse(run.completedAt);
  if (!Number.isFinite(startedMs) || !Number.isFinite(completedMs) || completedMs < startedMs) {
    return undefined;
  }
  return { elapsedMs: Math.round(completedMs - startedMs) };
}
