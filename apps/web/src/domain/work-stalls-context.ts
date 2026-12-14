import type { WorkStallAction } from "@bitig/core";
import { createContext, useContext } from "react";
import type { WorkStallsState } from "../hooks/useWorkStalls";
import type { WorkStallView } from "../services/work-stalls";

export interface WorkStallsContextValue extends WorkStallsState {
  /** Open stalls indexed by `taskId` (a task can appear as a task stall or queue-entry stall). */
  readonly stallByTaskId: ReadonlyMap<string, WorkStallView>;
  /** Open stalls indexed by `queueEntryId`. */
  readonly stallByQueueEntryId: ReadonlyMap<string, WorkStallView>;
  /** Open queue-level stalls indexed by `queueId`. */
  readonly stallByQueueId: ReadonlyMap<string, WorkStallView>;
  /** All task IDs that currently have an open stall. */
  readonly stalledTaskIds: ReadonlySet<string>;
}

const EMPTY_MAP = new Map<string, WorkStallView>();
const EMPTY_STRING_MAP = new Map<string, string>();
const EMPTY_SET = new Set<string>();
const NOOP_ASYNC = (): Promise<void> => Promise.resolve();
const NOOP_ACT: (stallId: string, action: WorkStallAction) => Promise<void> = () => Promise.resolve();

const EMPTY_WORK_STALLS: WorkStallsContextValue = {
  stalls: [],
  waitingReasonByTaskId: EMPTY_STRING_MAP,
  busyStallId: null,
  actionError: null,
  isLoading: false,
  refresh: NOOP_ASYNC,
  actOnStall: NOOP_ACT,
  clearActionError: () => undefined,
  stallByTaskId: EMPTY_MAP,
  stallByQueueEntryId: EMPTY_MAP,
  stallByQueueId: EMPTY_MAP,
  stalledTaskIds: EMPTY_SET,
};

export const WorkStallsContext = createContext<WorkStallsContextValue>(EMPTY_WORK_STALLS);

/** Builds fast lookup maps from a list of open stalls. Task-subject stalls win over entry-subject stalls. */
function indexWorkStalls(stalls: readonly WorkStallView[]): {
  readonly stallByTaskId: Map<string, WorkStallView>;
  readonly stallByQueueEntryId: Map<string, WorkStallView>;
  readonly stallByQueueId: Map<string, WorkStallView>;
  readonly stalledTaskIds: Set<string>;
} {
  const stallByTaskId = new Map<string, WorkStallView>();
  const stallByQueueEntryId = new Map<string, WorkStallView>();
  const stallByQueueId = new Map<string, WorkStallView>();
  const stalledTaskIds = new Set<string>();

  for (const stall of stalls) {
    if (stall.clearedAt !== null) continue;
    if (stall.subject === "queue" && stall.queueId) {
      stallByQueueId.set(stall.queueId, stall);
    }
    if (stall.queueEntryId) {
      stallByQueueEntryId.set(stall.queueEntryId, stall);
    }
    if (stall.taskId) {
      stalledTaskIds.add(stall.taskId);
      const existing = stallByTaskId.get(stall.taskId);
      if (!existing || stall.subject === "task") {
        stallByTaskId.set(stall.taskId, stall);
      }
    }
  }
  return { stallByTaskId, stallByQueueEntryId, stallByQueueId, stalledTaskIds };
}

export function buildWorkStallsContextValue(value: WorkStallsState): WorkStallsContextValue {
  return { ...value, ...indexWorkStalls(value.stalls) };
}

export function useWorkStallsContext(): WorkStallsContextValue {
  return useContext(WorkStallsContext);
}
