import {
  isPullRequestWatchBackgroundTaskId,
  type T3PendingBackgroundTask,
  type T3RunSummary,
  type T3RunUsageReadout,
  type T3ThreadSummary,
} from "@bitig/core";

/**
 * Parses T3's `pendingBackgroundTasks` array, returning `undefined` when the field is absent or
 * malformed so callers can tell whether T3 reported it (#BIT-280). Drops synthetic PR-watch
 * entries (`pull-request-watch:…`) that should not keep a run in `working`.
 */
export function parsePendingBackgroundTasks(raw: unknown): T3PendingBackgroundTask[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const tasks: T3PendingBackgroundTask[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const taskId = item.trim();
      if (!taskId || isPullRequestWatchBackgroundTaskId(taskId)) continue;
      tasks.push({ taskId });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const taskId =
      typeof rec.taskId === "string" && rec.taskId.trim().length > 0
        ? rec.taskId.trim()
        : typeof rec.id === "string" && rec.id.trim().length > 0
          ? rec.id.trim()
          : "";
    if (!taskId || isPullRequestWatchBackgroundTaskId(taskId)) continue;
    tasks.push({
      taskId,
      ...(typeof rec.kind === "string" && rec.kind.trim().length > 0 ? { kind: rec.kind.trim() } : {}),
      ...(typeof rec.description === "string" && rec.description.trim().length > 0
        ? { description: rec.description.trim() }
        : {}),
      ...(typeof rec.awaited === "boolean" ? { awaited: rec.awaited } : {}),
    });
  }
  return tasks;
}

export function parseThreadSummary(
  rawThread: unknown,
  fallbackPendingBackgroundTasks?: unknown,
): T3ThreadSummary | undefined {
  if (!rawThread || typeof rawThread !== "object") return undefined;
  const rec = rawThread as Record<string, unknown>;
  const pendingBackgroundTasks =
    parsePendingBackgroundTasks(rec.pendingBackgroundTasks) ??
    parsePendingBackgroundTasks(fallbackPendingBackgroundTasks);
  return {
    ...(typeof rec.status === "string" ? { status: rec.status } : {}),
    ...(typeof rec.pendingRequestCount === "number"
      ? { pendingRequestCount: rec.pendingRequestCount }
      : {}),
    ...(typeof rec.activeRunId === "string" || rec.activeRunId === null
      ? { activeRunId: rec.activeRunId }
      : {}),
    ...(typeof rec.itemCount === "number" && Number.isInteger(rec.itemCount) && rec.itemCount >= 0
      ? { itemCount: rec.itemCount }
      : {}),
    ...(pendingBackgroundTasks !== undefined ? { pendingBackgroundTasks } : {}),
  };
}

export function parseRecentRuns(rawRuns: unknown): T3RunSummary[] {
  if (!Array.isArray(rawRuns)) return [];
  const recentRuns: T3RunSummary[] = [];
  for (const item of rawRuns) {
    if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      recentRuns.push({
        ...(typeof rec.status === "string" ? { status: rec.status } : {}),
        ...(typeof rec.state === "string" ? { state: rec.state } : {}),
        ...(typeof rec.startedAt === "string" ? { startedAt: rec.startedAt } : {}),
        ...(typeof rec.completedAt === "string" ? { completedAt: rec.completedAt } : {}),
      });
    }
  }
  return recentRuns;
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
