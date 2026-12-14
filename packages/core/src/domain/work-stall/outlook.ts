import type { Task } from "../types";
import type { QueuedWork, StallIndex } from "./snapshot";
import { WORK_STALL_REASON_MAX, type WorkStallCode } from "./types";

export interface StalledOutlook {
  readonly kind: "stalled";
  readonly code: WorkStallCode;
  readonly reason: string;
  /** Epoch milliseconds. */
  readonly since: number;
}

/**
 * Whether unfinished work can still move on.
 * - `moving`: a live run is working on it.
 * - `waiting`: it waits on a person, or on something with a known end such as a provider reset.
 * - `pending`: Bitig should start it or act on it by itself soon.
 * - `idle`: nobody is set to work on it.
 * - `settled`: it is finished.
 */
export type Outlook = { readonly kind: "moving" | "waiting" | "pending" | "idle" | "settled" } | StalledOutlook;

export const MOVING: Outlook = { kind: "moving" };
export const WAITING: Outlook = { kind: "waiting" };
export const PENDING: Outlook = { kind: "pending" };
export const IDLE: Outlook = { kind: "idle" };
export const SETTLED: Outlook = { kind: "settled" };

export interface StallAssessor {
  readonly index: StallIndex;
  readonly assessTask: (task: Task) => Outlook;
  readonly assessQueued: (work: QueuedWork) => Outlook;
}

/** The first outlook of the first kind that occurs, in order of `kinds`. */
export function firstOfKind(outlooks: readonly Outlook[], kinds: readonly Outlook["kind"][]): Outlook | undefined {
  for (const kind of kinds) {
    const found = outlooks.find((outlook) => outlook.kind === kind);
    if (found) return found;
  }
  return undefined;
}

export function stalled(code: WorkStallCode, since: number, reason: string): StalledOutlook {
  return { kind: "stalled", code, since, reason: reason.slice(0, WORK_STALL_REASON_MAX).trim() };
}

/**
 * Counts a condition as stalled once it lasted for the grace time. A task that is already stalled stays
 * stalled: a write that only touches its timestamps must not end the stall and start a new one.
 */
export function stalledAfterGrace({ index }: StallAssessor, taskId: string, outlook: StalledOutlook): Outlook {
  const { now, graceMs } = index.snapshot;
  return index.stalledTaskIds.has(taskId) || now - outlook.since >= graceMs ? outlook : PENDING;
}
