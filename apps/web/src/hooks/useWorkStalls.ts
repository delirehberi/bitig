import {
  taskCode,
  workStallActions,
  type Project,
  type Task,
  type WorkQueueEntry,
  type WorkStall,
  type WorkStallAction,
} from "@bitig/core";
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { formatWaitingReason, type TaskCodeLookup } from "../domain/waiting-reason";
import { fetchWorkQueues, type WorkQueueView } from "../services/work-queue";
import { actOnWorkStall, fetchWorkStalls, WorkStallApiError, type WorkStallView } from "../services/work-stalls";
import { useRealtimeEvent } from "./useRealtime";

export interface UseWorkStallsOptions {
  readonly enabled: boolean;
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
}

export interface WorkStallsState {
  readonly stalls: readonly WorkStallView[];
  /** Plain-words queue waiting reason per taskId across open work queues. */
  readonly waitingReasonByTaskId: ReadonlyMap<string, string>;
  /** Stall id currently executing a person action (`restart`, `skip`, `remove`). */
  readonly busyStallId: string | null;
  readonly actionError: string | null;
  readonly isLoading: boolean;
  readonly refresh: () => Promise<void>;
  readonly actOnStall: (stallId: string, action: WorkStallAction) => Promise<void>;
  readonly clearActionError: () => void;
}

const CONFLICT_STATUS = 409;
const OPEN_QUEUE_STATES = new Set(["planning", "active", "paused"]);
const ACTIVE_ENTRY_STATES = new Set(["waiting", "ready", "running", "failed"]);

function compareStalls(a: WorkStallView, b: WorkStallView): number {
  const bySince = a.since.localeCompare(b.since);
  return bySince !== 0 ? bySince : a.id.localeCompare(b.id);
}

function resolveTaskMeta(
  taskId: string | null,
  previous: WorkStallView | undefined,
  lookups: TaskLookups,
): { readonly taskCode?: string; readonly taskTitle?: string } {
  const task = taskId ? lookups.taskById.get(taskId) : undefined;
  const taskCodeValue = (taskId ? lookups.codeById.get(taskId) : undefined) ?? previous?.taskCode;
  const taskTitleValue = task?.title ?? previous?.taskTitle;
  return {
    ...(taskCodeValue ? { taskCode: taskCodeValue } : {}),
    ...(taskTitleValue ? { taskTitle: taskTitleValue } : {}),
  };
}

function toView(stall: WorkStall, previous: WorkStallView | undefined, lookups: TaskLookups): WorkStallView {
  return {
    ...stall,
    actions: stall.clearedAt === null ? workStallActions(stall) : [],
    ...resolveTaskMeta(stall.taskId, previous, lookups),
  };
}

interface TaskLookups {
  readonly taskById: ReadonlyMap<string, Task>;
  readonly codeById: TaskCodeLookup;
}

/** Merges a realtime `work_stall.updated` event into the open stall list. */
function applyStallRealtimeUpdate(
  stalls: readonly WorkStallView[],
  stall: WorkStall,
  lookups: TaskLookups,
): WorkStallView[] {
  if (stall.clearedAt !== null) {
    return stalls.filter((item) => item.id !== stall.id);
  }
  const previous = stalls.find((item) => item.id === stall.id);
  const view = toView(stall, previous, lookups);
  const rest = stalls.filter((item) => item.id !== stall.id);
  return [...rest, view].sort(compareStalls);
}

function buildWaitingReasonMap(queues: readonly WorkQueueView[], codeById: TaskCodeLookup): Map<string, string> {
  const map = new Map<string, string>();
  for (const queue of queues) {
    if (!OPEN_QUEUE_STATES.has(queue.state)) continue;
    for (const entry of queue.entries) {
      if (!ACTIVE_ENTRY_STATES.has(entry.state)) continue;
      const formatted = formatWaitingReason(entry.waitingReason, codeById);
      if (formatted) map.set(entry.taskId, formatted);
    }
  }
  return map;
}

function applyQueueEntryReasonUpdate(queues: readonly WorkQueueView[], updated: WorkQueueEntry): WorkQueueView[] {
  return queues.map((queue) => {
    if (queue.id !== updated.queueId) return queue;
    const entries = queue.entries.map((entry) =>
      entry.id === updated.id ? { ...entry, state: updated.state, waitingReason: updated.waitingReason } : entry,
    );
    return { ...queue, entries };
  });
}

function describeActionError(error: unknown): string {
  return error instanceof WorkStallApiError ? error.message : "Could not complete that action";
}

function useTaskLookups(tasks: readonly Task[], projects: readonly Project[]): TaskLookups {
  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const codeById = useMemo(() => {
    const projectById = new Map(projects.map((project) => [project.id, project]));
    const map = new Map<string, string>();
    for (const task of tasks) {
      const code = taskCode(task, projectById.get(task.projectId));
      if (code) map.set(task.id, code);
    }
    return map;
  }, [tasks, projects]);
  return { taskById, codeById };
}

async function fetchStallsAndQueues(signal: AbortSignal): Promise<{
  readonly stalls?: readonly WorkStallView[];
  readonly queues?: readonly WorkQueueView[];
}> {
  const [stallsResult, queuesResult] = await Promise.allSettled([fetchWorkStalls(signal), fetchWorkQueues(signal)]);
  return {
    ...(stallsResult.status === "fulfilled" ? { stalls: stallsResult.value } : {}),
    ...(queuesResult.status === "fulfilled" ? { queues: queuesResult.value } : {}),
  };
}

function useWorkStallsLoader(
  enabled: boolean,
  setStalls: Dispatch<SetStateAction<readonly WorkStallView[]>>,
  setQueues: Dispatch<SetStateAction<readonly WorkQueueView[]>>,
) {
  const [isLoading, setIsLoading] = useState(enabled);
  const controllerRef = useRef<AbortController | null>(null);

  const load = useCallback(async (): Promise<void> => {
    if (!enabled) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const result = await fetchStallsAndQueues(controller.signal);
    if (controller.signal.aborted) return;
    if (result.stalls) setStalls(result.stalls);
    if (result.queues) setQueues(result.queues);
    setIsLoading(false);
  }, [enabled, setStalls, setQueues]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    void fetchStallsAndQueues(controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.stalls) setStalls(result.stalls);
      if (result.queues) setQueues(result.queues);
      setIsLoading(false);
    });
    return () => {
      controller.abort();
    };
  }, [enabled, setStalls, setQueues]);

  return { isLoading: enabled && isLoading, load };
}

function useWorkStallsActions(
  setStalls: Dispatch<SetStateAction<readonly WorkStallView[]>>,
  load: () => Promise<void>,
) {
  const [busyStallId, setBusyStallId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const actOnStall = useCallback(
    async (stallId: string, action: WorkStallAction): Promise<void> => {
      setBusyStallId(stallId);
      setActionError(null);
      try {
        const updated = await actOnWorkStall(stallId, action);
        setStalls((prev) =>
          updated.clearedAt !== null
            ? prev.filter((item) => item.id !== updated.id)
            : prev.map((item) => (item.id === updated.id ? updated : item)),
        );
      } catch (error) {
        setActionError(describeActionError(error));
        if (error instanceof WorkStallApiError && error.status === CONFLICT_STATUS) {
          void load();
        }
      } finally {
        setBusyStallId(null);
      }
    },
    [load, setStalls],
  );

  const clearActionError = useCallback(() => {
    setActionError(null);
  }, []);

  return { busyStallId, actionError, actOnStall, clearActionError };
}

/**
 * Keeps open stalls (`/api/work-stalls`) and open queue waiting reasons (`/api/work-queues`)
 * live in Cloudflare mode via realtime events, and wires person actions (`restart`, `skip`, `remove`).
 */
export function useWorkStalls({ enabled, tasks, projects }: UseWorkStallsOptions): WorkStallsState {
  const [stalls, setStalls] = useState<readonly WorkStallView[]>([]);
  const [queues, setQueues] = useState<readonly WorkQueueView[]>([]);
  const lookups = useTaskLookups(tasks, projects);
  const { isLoading, load } = useWorkStallsLoader(enabled, setStalls, setQueues);
  const actions = useWorkStallsActions(setStalls, load);

  useRealtimeEvent((event) => {
    if (!enabled) return;
    if (event.type === "work_stall.updated") {
      setStalls((prev) => applyStallRealtimeUpdate(prev, event.stall, lookups));
    } else if (event.type === "work_queue_item.updated") {
      setQueues((prev) => applyQueueEntryReasonUpdate(prev, event.entry));
    } else if (event.type === "work_queue.updated" || event.type === "sync") {
      void load();
    }
  });

  const waitingReasonByTaskId = useMemo(
    () => buildWaitingReasonMap(queues, lookups.codeById),
    [queues, lookups.codeById],
  );

  return {
    stalls: enabled ? stalls : [],
    waitingReasonByTaskId: enabled ? waitingReasonByTaskId : new Map(),
    isLoading,
    refresh: load,
    ...actions,
  };
}
