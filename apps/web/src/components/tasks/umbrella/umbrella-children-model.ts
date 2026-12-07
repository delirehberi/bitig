import type {
  AgentRunChild,
  ParallelSkipReason,
  RealtimeEvent,
  UmbrellaChildItem,
  UmbrellaChildrenStatusResponse,
  UmbrellaProgressSummary,
} from "@bitig/core";

export const SKIP_REASON_LABELS: Record<ParallelSkipReason, string> = {
  already_running: "Already running",
  unapproved: "Awaiting approval",
  blocked: "Dependency",
  cap_reached: "Cap reached",
  running_solo_sibling: "Solo sibling running",
  no_touches: "No declared paths",
  not_parallel_safe: "Not parallel-safe",
  touches_serial_path: "Serial path",
  overlaps_running: "Path overlap",
  overlaps_picked: "Path overlap",
};

interface ChildStateDisplay {
  readonly label: string;
  readonly className: string;
}

function describeRunningChildState(runState: UmbrellaChildItem["runState"]): ChildStateDisplay {
  if (runState === "queued") {
    return { label: "Queued", className: "border-accent/40 bg-accent-soft text-accent-ink" };
  }
  if (runState === "waiting_for_approval") {
    return { label: "Waiting for approval", className: "border-danger/40 bg-danger-soft text-danger" };
  }
  if (runState === "limited") {
    return {
      label: "Paused at limit",
      className: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    };
  }
  return { label: "Running", className: "border-accent/40 bg-accent-soft text-accent-ink" };
}

export function isChildFinished(child: UmbrellaChildItem): boolean {
  return (
    child.taskStatus === "done" ||
    child.taskStatus === "archived" ||
    child.childState === "done"
  );
}

export function describeChildState(child: UmbrellaChildItem): ChildStateDisplay {
  if (child.isRunning) return describeRunningChildState(child.runState);
  if (isChildFinished(child)) {
    return { label: "Done", className: "border-ok/30 bg-ok-soft text-ok" };
  }
  if (child.childState === "needs_human" || child.needsHuman !== undefined) {
    return { label: "Needs input", className: "border-accent/40 bg-accent-soft text-accent-ink" };
  }
  if (child.childState === "failed" || child.runState === "failed") {
    return { label: "Failed", className: "border-danger/40 bg-danger-soft text-danger" };
  }
  if (child.childState === "stopped" || child.runState === "stopped") {
    return { label: "Stopped", className: "border-rule bg-paper-3 text-ink-3" };
  }
  if (child.pendingApproval === true) {
    return { label: "Awaiting approval", className: "border-dashed border-rule-strong bg-paper-3 text-ink-2" };
  }
  return { label: "Waiting", className: "border-rule bg-paper-2 text-ink-2" };
}

export function formatTierAndModel(item: {
  readonly levelKey?: string | undefined;
  readonly levelLabel?: string | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
}): { readonly tier?: string | undefined; readonly modelSummary?: string | undefined } {
  const tier = item.levelLabel ?? item.levelKey;
  const primaryModel = item.model ?? item.providerInstanceId;
  const modelParts = [
    ...(primaryModel ? [primaryModel] : []),
    ...(item.effort ? [item.effort] : []),
  ];
  const modelSummary = modelParts.length > 0 ? modelParts.join(" · ") : undefined;
  return {
    ...(tier ? { tier } : {}),
    ...(modelSummary ? { modelSummary } : {}),
  };
}

interface ChildTotals {
  running: number;
  merged: number;
  done: number;
  needsHuman: number;
  blocked: number;
  pendingApproval: number;
  inProgress: number;
}

function addChildToTotals(totals: ChildTotals, child: UmbrellaChildItem): void {
  const finishedStatus = child.taskStatus === "done" || child.taskStatus === "archived";
  if (child.isRunning) totals.running += 1;
  if (child.merged) totals.merged += 1;
  if (finishedStatus || child.childState === "done" || child.merged) totals.done += 1;
  if (child.taskStatus === "in_progress") totals.inProgress += 1;
  if (finishedStatus) return;
  addUnfinishedChildToTotals(totals, child);
}

function addUnfinishedChildToTotals(totals: ChildTotals, child: UmbrellaChildItem): void {
  if (child.needsHuman !== undefined) totals.needsHuman += 1;
  if (child.waitingReason?.reason === "blocked") totals.blocked += 1;
  if (child.pendingApproval === true) totals.pendingApproval += 1;
}

function computeProgressFromItems(children: readonly UmbrellaChildItem[]): UmbrellaProgressSummary {
  const totals = {
    running: 0,
    merged: 0,
    done: 0,
    needsHuman: 0,
    blocked: 0,
    pendingApproval: 0,
    inProgress: 0,
  };
  for (const child of children) {
    addChildToTotals(totals, child);
  }
  return { total: children.length, ...totals };
}

function mergeChildPatch(current: UmbrellaChildItem, patch: AgentRunChild): UmbrellaChildItem {
  const isRunning = patch.state === "running";
  const merged = Boolean(patch.mergedAt ?? patch.mergedSha);
  const clearWaiting = isRunning || patch.state === "done";
  return {
    ...current,
    childState: patch.state,
    isRunning,
    ...(patch.branch ? { branch: patch.branch } : {}),
    ...(patch.headSha ? { headSha: patch.headSha } : {}),
    merged,
    ...(patch.mergedAt ? { mergedAt: patch.mergedAt } : {}),
    ...(patch.mergedSha ? { mergedSha: patch.mergedSha } : {}),
    ...(clearWaiting ? { waitingReason: undefined, inReadyBatch: false } : {}),
  };
}

export function applyChildRealtimePatch(
  prev: UmbrellaChildrenStatusResponse | null,
  patch: AgentRunChild,
): UmbrellaChildrenStatusResponse | null {
  if (prev?.parentTaskId !== patch.parentTaskId) return prev;
  const idx = prev.children.findIndex((c) => c.taskId === patch.childTaskId);
  const current = idx === -1 ? undefined : prev.children[idx];
  if (!current) return prev;

  const nextChildren = [...prev.children];
  nextChildren[idx] = mergeChildPatch(current, patch);
  const removeFromBatch = patch.state === "running" || patch.state === "done";
  const nextReadyBatch = removeFromBatch
    ? prev.readyBatch.filter((item) => item.taskId !== patch.childTaskId)
    : prev.readyBatch;

  return {
    ...prev,
    children: nextChildren,
    readyBatch: nextReadyBatch,
    progress: computeProgressFromItems(nextChildren),
  };
}

function hasKnownChild(status: UmbrellaChildrenStatusResponse | null, candidateId: string): boolean {
  return Boolean(status?.children.some((c) => c.taskId === candidateId));
}

const BROAD_REFRESH_EVENTS = new Set<RealtimeEvent["type"]>([
  "task.updated",
  "task.created",
  "task.deleted",
  "sync",
]);

export function classifyUmbrellaRealtimeEvent(
  event: RealtimeEvent,
  taskId: string,
  status: UmbrellaChildrenStatusResponse | null,
): { readonly patch?: AgentRunChild | undefined; readonly reload: boolean } {
  if (event.type === "agent_run_child.updated") {
    const relevant = event.child.parentTaskId === taskId || hasKnownChild(status, event.child.childTaskId);
    return relevant ? { patch: event.child, reload: true } : { reload: false };
  }
  if (event.type === "agent_run.updated") {
    const relevant =
      event.run.taskId === taskId ||
      event.run.parentTaskId === taskId ||
      hasKnownChild(status, event.run.taskId);
    return { reload: relevant };
  }
  if (event.type === "task_run_profile.updated") {
    return { reload: event.taskId === taskId || hasKnownChild(status, event.taskId) };
  }
  return { reload: BROAD_REFRESH_EVENTS.has(event.type) };
}
