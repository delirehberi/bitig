import type { AgentRun, AgentRunState, T3ProjectActiveSession } from "@bitig/core";

/**
 * A working run whose last activity is older than this is shown as possibly stuck, on the task
 * board, the task detail header and the chat activity row (BIT-253). The dashboard uses it too.
 * T3 can leave a thread at `working` after the agent finished, but a long tool run can also stay
 * quiet for a while, so the threshold is a warning, not a verdict.
 */
export const POSSIBLY_STUCK_AFTER_MS = 1_800_000;

/** Run states whose agent is busy, so the task timeline shows the animated activity row. */
const BUSY_RUN_STATES: ReadonlySet<AgentRunState> = new Set<AgentRunState>([
  "queued",
  "working",
  "waiting_subagent",
]);

export type TaskRunBadgeKind = "working" | "possibly_stuck" | "waiting_for_you" | "failed" | "stopped";

export const TASK_RUN_BADGE_LABELS: Record<TaskRunBadgeKind, string> = {
  working: "working",
  possibly_stuck: "possibly stuck",
  waiting_for_you: "waiting for you",
  failed: "failed",
  stopped: "stopped",
};

export interface TaskRunBadge {
  readonly kind: TaskRunBadgeKind;
  /** The latest activity the badge's age is measured from, when one is known. */
  readonly lastActivityAt: string | undefined;
}

export interface TaskRunActivityInput {
  readonly run: AgentRun | null | undefined;
  /** The live T3 thread's `updatedAt`, from `useT3Runs().activeSessions`, when the thread is known. */
  readonly threadUpdatedAt?: string | undefined;
  /** The task's latest checkpoint time, when the caller has the checkpoints loaded. */
  readonly checkpointAt?: string | undefined;
  readonly taskUpdatedAt: string;
  readonly now: Date;
}

export function isBusyRunState(state: AgentRunState): boolean {
  return BUSY_RUN_STATES.has(state);
}

/** The live thread's `updatedAt` for `run`, matched by thread id (and host id when known). */
export function threadUpdatedAtFor(
  run: AgentRun | null | undefined,
  sessions: readonly T3ProjectActiveSession[],
): string | undefined {
  if (!run) return undefined;
  return sessions.find(
    (session) =>
      session.threadId === run.threadId &&
      (run.hostId === undefined || session.hostId === undefined || session.hostId === run.hostId),
  )?.updatedAt;
}

/**
 * The latest parseable timestamp among `candidates`. Unparseable or missing values never win, so a
 * bad value can only make the age fall back to an older signal, never show a wrong future age.
 */
export function latestActivityAt(candidates: readonly (string | undefined)[]): string | undefined {
  let latest: string | undefined;
  let latestTime = Number.NaN;
  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    const time = Date.parse(candidate);
    if (Number.isNaN(time)) continue;
    if (Number.isNaN(latestTime) || time > latestTime) {
      latest = candidate;
      latestTime = time;
    }
  }
  return latest;
}

/**
 * The run's last activity: the latest of the live T3 thread's `updatedAt`, the run record's
 * `updatedAt`, and the task's latest agent checkpoint. Falls back to `taskUpdatedAt` only when no
 * run-level signal is parseable, so human edits to the task never mask a stuck working run.
 */
export function runLastActivityAt({
  run,
  threadUpdatedAt,
  checkpointAt,
  taskUpdatedAt,
}: Omit<TaskRunActivityInput, "now">): string | undefined {
  return latestActivityAt([threadUpdatedAt, run?.updatedAt, checkpointAt]) ?? latestActivityAt([taskUpdatedAt]);
}

/**
 * Whether a `working` run has been silent for longer than `POSSIBLY_STUCK_AFTER_MS`. Only `working`
 * counts: `waiting_subagent` waits on a child by design, and `queued` is waiting to be dispatched.
 * Without a usable activity time the run is not flagged, because its age is unknown.
 */
export function isPossiblyStuck(
  state: AgentRunState,
  lastActivityAt: string | undefined,
  now: Date,
): boolean {
  if (state !== "working" || lastActivityAt === undefined) return false;
  const parsed = Date.parse(lastActivityAt);
  if (Number.isNaN(parsed)) return false;
  return now.getTime() - parsed > POSSIBLY_STUCK_AFTER_MS;
}

/** The header and card badge for a task's run, or `undefined` when the run has nothing to show. */
export function taskRunBadge(input: TaskRunActivityInput): TaskRunBadge | undefined {
  const { run, now } = input;
  if (!run) return undefined;
  const lastActivityAt = runLastActivityAt(input);
  switch (run.state) {
    case "queued":
    case "waiting_subagent":
      return { kind: "working", lastActivityAt };
    case "working":
      return {
        kind: isPossiblyStuck(run.state, lastActivityAt, now) ? "possibly_stuck" : "working",
        lastActivityAt,
      };
    case "waiting_for_approval":
      return { kind: "waiting_for_you", lastActivityAt };
    case "failed":
      return { kind: "failed", lastActivityAt };
    case "stopped":
      return { kind: "stopped", lastActivityAt };
    case "finished":
    case "offline":
      return undefined;
  }
}
