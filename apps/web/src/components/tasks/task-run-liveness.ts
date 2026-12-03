import { runPauseLabel, type AgentRun, type AgentRunState, type T3ProjectActiveSession, type TaskStatus } from "@bitig/core";
import { cleanT3Link } from "../projects/activeSessions";
import { describeRunFailover } from "./run-failover-labels";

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

/**
 * Run states where the agent's turn ended while its task is still in progress, so a person has
 * to review the result or send the agent on. `offline` is not here: the host is unreachable and
 * nothing is waiting on the person, so those tasks show as stalled instead.
 */
export type EndedAgentRunState = "finished" | "failed" | "stopped";

const ENDED_RUN_STATES: ReadonlySet<AgentRunState> = new Set<AgentRunState>([
  "finished",
  "failed",
  "stopped",
]);

export type TaskRunBadgeKind =
  | "working"
  | "failover_active"
  | "retrying"
  | "paused_limit"
  | "paused"
  | "possibly_stuck"
  | "waiting_for_you"
  | "turn_ended"
  | "failed"
  | "stopped";

export const TASK_RUN_BADGE_LABELS: Record<TaskRunBadgeKind, string> = {
  working: "working",
  failover_active: "on fallback provider",
  retrying: "retrying",
  paused_limit: "paused at limit",
  paused: "paused",
  possibly_stuck: "possibly stuck",
  waiting_for_you: "waiting for you",
  turn_ended: "turn ended",
  failed: "failed",
  stopped: "stopped",
};

export interface TaskRunBadge {
  readonly runId?: string | undefined;
  readonly kind: TaskRunBadgeKind;
  /** Optional custom badge copy (e.g. failover/pause text in #BIT-301 or failure class in #BIT-312). */
  readonly label?: string | undefined;
  /** Optional tooltip shown on hover (e.g. exact local reset timestamp or full failure context). */
  readonly tooltip?: string | undefined;
  /** The latest activity the badge's age is measured from, when one is known. */
  readonly lastActivityAt: string | undefined;
  /** Validated http(s) link to the T3 thread, shown on `"turn_ended"` badges (BIT-252). */
  readonly threadLink?: string | undefined;
}

export interface TaskRunActivityInput {
  readonly run: AgentRun | null | undefined;
  /** The live T3 thread's `updatedAt`, from `useT3Runs().activeSessions`, when the thread is known. */
  readonly threadUpdatedAt?: string | undefined;
  /** The task's latest checkpoint time, when the caller has the checkpoints loaded. */
  readonly checkpointAt?: string | undefined;
  readonly taskUpdatedAt: string;
  /** Task status, needed to detect an ended run on a still-open `in_progress` task (BIT-252). */
  readonly taskStatus?: TaskStatus | undefined;
  /** Task `needsHuman` flag; when set, `"turn_ended"` is suppressed in favour of the human prompt. */
  readonly taskNeedsHuman?: string | undefined;
  /** Task `pendingApproval` flag; Backlog tasks are excluded from open-task ended-run detection. */
  readonly taskPendingApproval?: boolean | undefined;
  readonly now: Date;
}

export function isBusyRunState(state: AgentRunState): boolean {
  return BUSY_RUN_STATES.has(state);
}

export function isEndedRunState(state: AgentRunState): state is EndedAgentRunState {
  return ENDED_RUN_STATES.has(state);
}

/**
 * Returns the ended run state (`finished`, `failed`, or `stopped`) when an agent's run ended while
 * its task is still open (`in_progress`, approved, and without `needsHuman`). Shared by the
 * dashboard's `agent_stopped` inbox rule and the task run badge's `"turn ended"` state (BIT-252).
 */
export function endedRunOnOpenTask(
  task: {
    readonly status: TaskStatus;
    readonly needsHuman?: string | undefined;
    readonly pendingApproval?: boolean | undefined;
  },
  run: Pick<AgentRun, "state"> | null | undefined,
): EndedAgentRunState | undefined {
  if (!run || !isEndedRunState(run.state)) return undefined;
  if (task.status !== "in_progress" || task.needsHuman !== undefined || task.pendingApproval === true) {
    return undefined;
  }
  return run.state;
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
  const { run, now, taskStatus, taskNeedsHuman, taskPendingApproval } = input;
  if (!run) return undefined;
  const lastActivityAt = runLastActivityAt(input);
  const pauseLabel = runPauseLabel(run);
  if (pauseLabel) return { kind: "paused", label: pauseLabel, lastActivityAt };
  switch (run.state) {
    case "limited": {
      const failover = describeRunFailover(run, now);
      if (failover) {
        return {
          kind: failover.kind,
          label: failover.badgeLabel,
          ...(failover.tooltip ? { tooltip: failover.tooltip } : {}),
          lastActivityAt: undefined,
        };
      }
      return { kind: "paused_limit", lastActivityAt: undefined };
    }
    case "queued":
    case "waiting_subagent": {
      const failover = describeRunFailover(run, now);
      if (failover) {
        return {
          kind: failover.kind,
          runId: run.id,
          label: failover.badgeLabel,
          ...(failover.tooltip ? { tooltip: failover.tooltip } : {}),
          lastActivityAt,
        };
      }
      return { kind: "working", lastActivityAt, runId: run.id };
    }
    case "working": {
      if (isPossiblyStuck(run.state, lastActivityAt, now)) {
        return { kind: "possibly_stuck", lastActivityAt, runId: run.id };
      }
      const failover = describeRunFailover(run, now);
      if (failover) {
        return {
          kind: failover.kind,
          runId: run.id,
          label: failover.badgeLabel,
          ...(failover.tooltip ? { tooltip: failover.tooltip } : {}),
          lastActivityAt,
        };
      }
      return { kind: "working", lastActivityAt, runId: run.id };
    }
    case "waiting_for_approval":
      return { kind: "waiting_for_you", lastActivityAt };
    case "failed":
      return { kind: "failed", lastActivityAt };
    case "stopped":
      return { kind: "stopped", lastActivityAt };
    case "finished": {
      if (taskStatus === undefined) return undefined;
      if (
        endedRunOnOpenTask(
          {
            status: taskStatus,
            needsHuman: taskNeedsHuman,
            pendingApproval: taskPendingApproval,
          },
          run,
        ) !== "finished"
      ) {
        return undefined;
      }
      const threadLink = cleanT3Link(run.link);
      return {
        kind: "turn_ended",
        lastActivityAt: latestActivityAt([run.updatedAt]),
        ...(threadLink !== undefined ? { threadLink } : {}),
      };
    }
    case "offline":
      return undefined;
  }
}
