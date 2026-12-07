import { normalizePathGlob } from "./normalize";
import { findOverlappingPaths } from "./paths";
import type { TaskRunProfile } from "./profile";
import { DEFAULT_MAX_PARALLEL_CHILDREN } from "./settings";

export interface RunningParallelTask {
  readonly id: string;
  readonly code?: string | undefined;
  readonly touches?: readonly string[] | null | undefined;
  readonly parallelSafe?: boolean | null | undefined;
}

export interface ParallelBatchCandidate {
  readonly id: string;
  readonly code?: string | undefined;
  /** Whether the task is approved (set to `false` or set `pendingApproval: true` when awaiting human approval). */
  readonly approved?: boolean | undefined;
  readonly pendingApproval?: boolean | undefined;
  /** Unfinished dependency IDs or codes blocking this task (`true` or non-empty array means blocked). */
  readonly blocked?: boolean | undefined;
  readonly blockedBy?: readonly string[] | null | undefined;
  /** Declared path globs on the candidate's run profile (`touches` or `profile.touches`). */
  readonly touches?: readonly string[] | null | undefined;
  /** Whether the candidate is marked parallel-safe (`false` forces solo execution). */
  readonly parallelSafe?: boolean | null | undefined;
  readonly profile?: Pick<TaskRunProfile, "touches" | "parallelSafe"> | null | undefined;
}

export interface PickParallelBatchOptions {
  /** Currently running sibling tasks under the same umbrella. */
  readonly running?: Iterable<RunningParallelTask> | null | undefined;
  /** Maximum concurrent children allowed (defaults to `DEFAULT_MAX_PARALLEL_CHILDREN` = 3). */
  readonly cap?: number | null | undefined;
  /** Project serial path globs (e.g. migrations, lockfiles) that may never run alongside other tasks. */
  readonly serialPaths?: Iterable<string> | null | undefined;
}

export type ParallelSkipReason =
  | "already_running"
  | "unapproved"
  | "blocked"
  | "cap_reached"
  | "running_solo_sibling"
  | "no_touches"
  | "not_parallel_safe"
  | "touches_serial_path"
  | "overlaps_running"
  | "overlaps_picked";

export interface SkippedParallelCandidate<T extends ParallelBatchCandidate = ParallelBatchCandidate> {
  readonly task: T;
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly reason: ParallelSkipReason;
  readonly message: string;
  /** ID or code of the running or picked sibling that blocked this candidate, when applicable. */
  readonly blockingTask?: string | undefined;
  /** The serial path or overlapping path glob that blocked this candidate, when applicable. */
  readonly blockingPath?: string | undefined;
}

export interface ParallelBatchResult<T extends ParallelBatchCandidate = ParallelBatchCandidate> {
  readonly picked: readonly T[];
  readonly skipped: readonly SkippedParallelCandidate<T>[];
}

type SkipDetails = Pick<SkippedParallelCandidate, "reason" | "message" | "blockingTask" | "blockingPath">;
type SoloReason = "not_parallel_safe" | "no_touches" | "touches_serial_path";

interface BatchState<T extends ParallelBatchCandidate> {
  readonly running: readonly RunningParallelTask[];
  readonly runningIds: ReadonlySet<string>;
  readonly cap: number;
  readonly serialPaths: readonly string[];
  readonly picked: T[];
  readonly skipped: SkippedParallelCandidate<T>[];
  readonly runningTouches: ReadonlyMap<string, readonly string[]>;
  readonly pickedTouches: Map<string, readonly string[]>;
  readonly runningSolo: SkipDetails | undefined;
  pickedSolo: SkipDetails | undefined;
}

function taskLabel(task: { readonly id: string; readonly code?: string | undefined }): string {
  return task.code ?? task.id;
}

function resolveCandidateTouches(task: ParallelBatchCandidate): string[] {
  return (task.touches ?? task.profile?.touches ?? []).map(normalizePathGlob).filter(Boolean);
}

function soloReason(
  task: ParallelBatchCandidate,
  touches: readonly string[],
  serialPaths: readonly string[],
):
  | {
      readonly reason: SoloReason;
      readonly path?: string;
    }
  | undefined {
  if (task.parallelSafe === false || task.profile?.parallelSafe === false) return { reason: "not_parallel_safe" };
  if (touches.length === 0) return { reason: "no_touches" };
  const serialOverlap = findOverlappingPaths(touches, serialPaths);
  return serialOverlap ? { reason: "touches_serial_path", path: serialOverlap[1] } : undefined;
}

function soloMessage(reason: SoloReason, path: string | undefined): string {
  switch (reason) {
    case "not_parallel_safe":
      return "is not parallel-safe";
    case "no_touches":
      return "has no declared touched paths";
    case "touches_serial_path":
      return `touches serial path "${String(path)}"`;
  }
}

function runningSoloConstraint(
  running: readonly RunningParallelTask[],
  touchesById: ReadonlyMap<string, readonly string[]>,
  serialPaths: readonly string[],
): SkipDetails | undefined {
  for (const task of running) {
    const solo = soloReason(task, touchesById.get(task.id) ?? [], serialPaths);
    if (!solo) continue;
    return {
      reason: "running_solo_sibling",
      message: `Running task ${taskLabel(task)} ${soloMessage(solo.reason, solo.path)} and must run alone`,
      blockingTask: taskLabel(task),
      ...(solo.path ? { blockingPath: solo.path } : {}),
    };
  }
  return undefined;
}

function candidateEligibility<T extends ParallelBatchCandidate>(
  task: T,
  state: BatchState<T>,
): SkipDetails | undefined {
  if (state.runningIds.has(task.id))
    return { reason: "already_running", message: `Task ${taskLabel(task)} is already running` };
  if (task.approved === false || task.pendingApproval === true) {
    return { reason: "unapproved", message: `Task ${taskLabel(task)} is awaiting human approval` };
  }
  const explicitBlockers = (task.blockedBy ?? []).filter(Boolean);
  const blockers =
    explicitBlockers.length > 0 ? explicitBlockers : task.blocked === true ? ["unfinished dependency"] : [];
  if (blockers.length > 0) {
    return {
      reason: "blocked",
      message: `Task ${taskLabel(task)} is blocked by unfinished dependencies: ${blockers.join(", ")}`,
      blockingTask: blockers[0],
    };
  }
  if (state.running.length + state.picked.length >= state.cap) {
    return { reason: "cap_reached", message: `Parallel cap (${String(state.cap)}) reached` };
  }
  return state.runningSolo ?? state.pickedSolo;
}

function overlappingSibling(
  candidate: { readonly task: ParallelBatchCandidate; readonly touches: readonly string[] },
  siblings: readonly RunningParallelTask[],
  touchesById: ReadonlyMap<string, readonly string[]>,
  kind: "running" | "picked",
): SkipDetails | undefined {
  for (const sibling of siblings) {
    const match = findOverlappingPaths(candidate.touches, touchesById.get(sibling.id) ?? []);
    if (!match) continue;
    return {
      reason: kind === "running" ? "overlaps_running" : "overlaps_picked",
      message: `Task ${taskLabel(candidate.task)} path "${match[0]}" overlaps ${kind} task ${taskLabel(sibling)} path "${match[1]}"`,
      blockingTask: taskLabel(sibling),
      blockingPath: match[0],
    };
  }
  return undefined;
}

function skipCandidate<T extends ParallelBatchCandidate>(task: T, details: SkipDetails, state: BatchState<T>): void {
  state.skipped.push({
    task,
    taskId: task.id,
    ...(task.code ? { code: task.code } : {}),
    reason: details.reason,
    message: details.message,
    ...(details.blockingTask ? { blockingTask: details.blockingTask } : {}),
    ...(details.blockingPath ? { blockingPath: details.blockingPath } : {}),
  });
}

function pickCandidate<T extends ParallelBatchCandidate>(task: T, state: BatchState<T>): void {
  const ineligible = candidateEligibility(task, state);
  if (ineligible) {
    skipCandidate(task, ineligible, state);
    return;
  }
  const touches = resolveCandidateTouches(task);
  const solo = soloReason(task, touches, state.serialPaths);
  if (solo && state.running.length + state.picked.length > 0) {
    skipSoloCandidate(task, solo, state);
    return;
  }
  if (!solo) {
    const overlap =
      overlappingSibling({ task, touches }, state.running, state.runningTouches, "running") ??
      overlappingSibling({ task, touches }, state.picked, state.pickedTouches, "picked");
    if (overlap) {
      skipCandidate(task, overlap, state);
      return;
    }
  }
  state.picked.push(task);
  state.pickedTouches.set(task.id, touches);
  if (solo)
    state.pickedSolo = {
      reason: solo.reason,
      message: `Picked task ${taskLabel(task)} ${soloMessage(solo.reason, solo.path)} and must run alone`,
      blockingTask: taskLabel(task),
      ...(solo.path ? { blockingPath: solo.path } : {}),
    };
}

function skipSoloCandidate<T extends ParallelBatchCandidate>(
  task: T,
  solo: { readonly reason: SoloReason; readonly path?: string },
  state: BatchState<T>,
): void {
  const blocker = state.running[0] ?? state.picked[0];
  skipCandidate(
    task,
    {
      reason: solo.reason,
      message: `Task ${taskLabel(task)} ${soloMessage(solo.reason, solo.path)} and cannot run alongside other tasks`,
      ...(blocker ? { blockingTask: taskLabel(blocker) } : {}),
      ...(solo.path ? { blockingPath: solo.path } : {}),
    },
    state,
  );
}

/**
 * Picks the next batch of child tasks that may run in parallel (#BIT-184):
 * - Only approved, unblocked tasks are eligible.
 * - Respects `cap` (including `running` tasks).
 * - A task with no `touches`, with `parallelSafe === false`, or touching any `serialPaths`
 *    is a "solo" task: it may only be picked when nothing is `running` and nothing else has
 *   been picked yet, and once picked it closes the batch so no other task runs alongside it.
 * - Similarly, if a currently `running` task has no `touches`, has `parallelSafe === false`,
 *   or touches `serialPaths`, no additional tasks can start alongside it.
 * - A candidate whose `touches` overlap a `running` task or an already `picked` task is skipped.
 */
export function pickParallelBatch<T extends ParallelBatchCandidate>(
  candidates: Iterable<T>,
  options: PickParallelBatchOptions = {},
): ParallelBatchResult<T> {
  const running = [...(options.running ?? [])];
  const serialPaths = [...(options.serialPaths ?? [])].map(normalizePathGlob).filter(Boolean);
  const runningTouches = new Map(
    running.map((task) => [task.id, (task.touches ?? []).map(normalizePathGlob).filter(Boolean)]),
  );
  const state: BatchState<T> = {
    running,
    runningIds: new Set(running.map((task) => task.id)),
    serialPaths,
    runningTouches,
    cap:
      options.cap === undefined || options.cap === null
        ? DEFAULT_MAX_PARALLEL_CHILDREN
        : Math.max(0, Math.floor(options.cap)),
    picked: [],
    skipped: [],
    pickedTouches: new Map(),
    pickedSolo: undefined,
    runningSolo: runningSoloConstraint(running, runningTouches, serialPaths),
  };
  for (const candidate of candidates) pickCandidate(candidate, state);
  return { picked: state.picked, skipped: state.skipped };
}
