import { useEffect, useState, type RefObject } from "react";
import { isActiveAgentRunState } from "@bitig/core";
import type {
  AgentRun,
  Project,
  StorageProvider,
  T3ConnectionStatus,
  T3TaskRunLiveResponse,
  T3ContinueModelOption,
  T3ModelCapability,
  T3PendingQuestion,
  T3ProjectMapping,
} from "@bitig/core";
import { useRealtimeEvent } from "../../../hooks/useRealtime";
import { fetchTaskRunProfile, type TaskRunProfileResponse } from "../../../services/run-orchestration";
import {
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3ProjectMappings,
  fetchT3Runs,
  fetchTaskT3Run,
} from "../../../services/t3";
import {
  findActiveRootRun,
  resolveWaitingChildDetails,
  type WaitingChildDetails,
} from "./t3-section-helpers";

interface LiveRunHandlers {
  readonly applyLiveRun: (live: T3TaskRunLiveResponse) => void;
  readonly refreshRunStatus: (signal?: AbortSignal) => Promise<void>;
  readonly clearPendingQuestions: () => void;
  readonly setRun: (run: AgentRun | null) => void;
  readonly setResumeNotice: (notice: string | null) => void;
}

async function loadConnectionAndCaps(
  taskId: string,
  projectId: string,
  signal: AbortSignal,
): Promise<{
  readonly connection: T3ConnectionStatus;
  readonly mapping: T3ProjectMapping | undefined;
  readonly capabilities: T3ModelCapability[];
}> {
  const [conn, mappings] = await Promise.all([
    fetchT3Connection(signal, { taskId }).catch((): T3ConnectionStatus => ({ connected: false })),
    fetchT3ProjectMappings(signal).catch((): T3ProjectMapping[] => []),
  ]);
  const capabilities =
    conn.connected && !conn.expired
      ? await fetchT3Capabilities(signal, { taskId }).catch((): T3ModelCapability[] => [])
      : [];
  return {
    connection: conn,
    mapping: mappings.find((m) => m.projectId === projectId),
    capabilities,
  };
}

export function useInitialT3Load(params: {
  readonly taskId: string;
  readonly projectId: string;
  readonly applyContinueOptions: (options: readonly T3ContinueModelOption[] | undefined) => void;
  readonly applyLiveRunRef: RefObject<(live: T3TaskRunLiveResponse) => void>;
}) {
  const { taskId, projectId, applyContinueOptions, applyLiveRunRef } = params;
  const [connection, setConnection] = useState<T3ConnectionStatus | null>(null);
  const [mapping, setMapping] = useState<T3ProjectMapping | undefined>(undefined);
  const [capabilities, setCapabilities] = useState<T3ModelCapability[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const runPromise = fetchTaskT3Run(taskId, controller.signal)
      .then((liveRun) => {
        if (!controller.signal.aborted) applyLiveRunRef.current(liveRun);
      })
      .catch(() => undefined);

    const connPromise = loadConnectionAndCaps(taskId, projectId, controller.signal).then((res) => {
      if (controller.signal.aborted) return;
      setConnection(res.connection);
      setMapping(res.mapping);
      if (res.connection.connected && !res.connection.expired) {
        setCapabilities(res.capabilities);
      }
    });

    void Promise.all([runPromise, connPromise]).finally(() => {
      if (!controller.signal.aborted) setIsLoading(false);
    });

    return () => {
      controller.abort();
    };
  }, [applyContinueOptions, applyLiveRunRef, projectId, taskId]);

  return { connection, mapping, capabilities, isLoading };
}

export function useTaskRunProfileState(
  taskId: string,
  runState: AgentRun["state"] | undefined,
  runLevelKey: string | undefined,
) {
  const [runProfile, setRunProfile] = useState<TaskRunProfileResponse | null>(null);

  // Reload when the run changes state, since "Retry on the next level up" is offered only after a failure.
  useEffect(() => {
    const controller = new AbortController();
    fetchTaskRunProfile(taskId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setRunProfile(res);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.warn("Could not load the task's run profile", err);
        }
      });
    return () => {
      controller.abort();
    };
  }, [taskId, runState, runLevelKey]);

  return { runProfile, setRunProfile };
}

export function useWaitingChildLookup(
  waitingForTaskId: string | undefined,
  storage: StorageProvider | undefined,
  project: Project | undefined,
  projects: readonly Project[] | undefined,
): WaitingChildDetails | null {
  const [waitingChild, setWaitingChild] = useState<WaitingChildDetails | null>(null);

  useEffect(() => {
    if (!waitingForTaskId) return;
    const controller = new AbortController();
    const childTaskRequest = storage
      ? storage.getTask(waitingForTaskId, { signal: controller.signal }).catch(() => null)
      : Promise.resolve(null);
    void childTaskRequest.then((childTask) => {
      if (controller.signal.aborted) return;
      setWaitingChild(resolveWaitingChildDetails(waitingForTaskId, childTask, project, projects));
    });
    return () => {
      controller.abort();
    };
  }, [waitingForTaskId, storage, project, projects]);

  return waitingChild;
}

export function useRootCheckoutGuard(
  canLookUpRootRuns: boolean,
  t3ProjectId: string | undefined,
  taskId: string,
) {
  const [rootBusyRun, setRootBusyRun] = useState<AgentRun | null>(null);

  useEffect(() => {
    if (!canLookUpRootRuns) return;
    const controller = new AbortController();
    fetchT3Runs(controller.signal)
      .then(({ runs }) => {
        if (!controller.signal.aborted) {
          setRootBusyRun(findActiveRootRun(runs, taskId, t3ProjectId));
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Could not check T3 sessions in the project root", err);
        setRootBusyRun(null);
      });
    return () => {
      controller.abort();
    };
  }, [canLookUpRootRuns, t3ProjectId, taskId]);

  return { visibleRootBusyRun: canLookUpRootRuns ? rootBusyRun : null, rootBusyRun, setRootBusyRun };
}

const REFRESH_TRIGGER_STATES = new Set<AgentRun["state"]>([
  "waiting_for_approval",
  "limited",
  "failed",
  "stopped",
]);

interface T3RealtimeParams {
  readonly taskId: string;
  readonly currentRunState: AgentRun["state"] | undefined;
  readonly pendingRequestId: string | undefined;
  readonly pendingQuestions: readonly T3PendingQuestion[];
  readonly rootBusyRun: AgentRun | null;
  readonly setRootBusyRun: (run: AgentRun | null) => void;
  readonly handlers: LiveRunHandlers;
}

function applyTaskRunUpdate(params: T3RealtimeParams, run: AgentRun): void {
  const { handlers } = params;
  handlers.setRun(run);
  if (run.state !== "limited") handlers.setResumeNotice(null);
  const stateChanged = params.currentRunState !== run.state;
  if (stateChanged && REFRESH_TRIGGER_STATES.has(run.state)) {
    void handlers.refreshRunStatus();
  } else if (
    run.state !== "waiting_for_approval" &&
    (params.pendingRequestId !== undefined || params.pendingQuestions.length > 0)
  ) {
    handlers.clearPendingQuestions();
  }
}

export function useTaskT3Realtime(params: T3RealtimeParams) {
  useRealtimeEvent((event) => {
    if (event.type !== "agent_run.updated") return;
    if (event.run.taskId === params.taskId) applyTaskRunUpdate(params, event.run);
    if (params.rootBusyRun?.threadId === event.run.threadId && !isActiveAgentRunState(event.run.state)) {
      params.setRootBusyRun(null);
    }
  });
}
