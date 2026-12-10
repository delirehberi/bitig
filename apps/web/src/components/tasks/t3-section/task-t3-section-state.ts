import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentRun,
  Project,
  RunNotificationLevel,
  StorageProvider,
  T3ContinueModelOption,
  T3ModelCapability,
  T3PendingQuestion,
  T3RuntimeMode,
  T3TaskRunLiveResponse,
  Task,
} from "@bitig/core";
import { useRunProfiles } from "../../../domain/run-profiles";
import type { TaskRunProfileResponse } from "../../../services/run-orchestration";
import { fetchTaskT3Run } from "../../../services/t3";
import { computeLaunchGateReason, defaultContinueKey, USE_RESOLVED_MODEL } from "./t3-section-helpers";
import {
  useInitialT3Load,
  useRootCheckoutGuard,
  useTaskRunProfileState,
  useTaskT3Realtime,
  useWaitingChildLookup,
} from "./useTaskT3Data";

export interface TaskT3SectionProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly projects?: readonly Project[] | undefined;
  readonly storage?: StorageProvider | undefined;
  readonly hasUnfinishedDependencies: boolean;
  readonly initialRun?: AgentRun | null | undefined;
  readonly onTaskUpdated?: ((task: Task) => void) | undefined;
  /** Reports the task's run and the T3 model list, so the comment box can switch models (#BIT-119). */
  readonly onT3ContextChange?:
    | ((context: { run: AgentRun | null; capabilities: T3ModelCapability[]; hasPermissionRequest?: boolean }) => void)
    | undefined;
  /** When provided, renders the run-header notification toggle next to the T3 run chip (#BIT-290). */
  readonly onNotificationLevelChange?: ((level: RunNotificationLevel | null) => unknown) | undefined;
}

/** Keeps a ref pointing at the latest value so async callbacks never read a stale closure. */
function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

function useT3RunRawState(initialRun: AgentRun | null | undefined) {
  const [run, setRun] = useState<AgentRun | null>(initialRun ?? null);
  const [pendingRequestId, setPendingRequestId] = useState<string | undefined>(undefined);
  const [pendingQuestions, setPendingQuestions] = useState<T3PendingQuestion[]>([]);
  const [isRequestUnknown, setIsRequestUnknown] = useState(true);
  const [stopReason, setStopReason] = useState<string | undefined>(undefined);
  const [continueOptions, setContinueOptions] = useState<T3ContinueModelOption[]>([]);
  const [selectedContinueKey, setSelectedContinueKey] = useState("");
  const [resumeNotice, setResumeNotice] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [selectedModelKey, setSelectedModelKey] = useState(USE_RESOLVED_MODEL);
  const [selectedRuntimeMode, setSelectedRuntimeMode] = useState<"" | T3RuntimeMode>("");
  const [useWorktree, setUseWorktree] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return {
    run,
    setRun,
    pendingRequestId,
    setPendingRequestId,
    pendingQuestions,
    setPendingQuestions,
    isRequestUnknown,
    setIsRequestUnknown,
    stopReason,
    setStopReason,
    continueOptions,
    setContinueOptions,
    selectedContinueKey,
    setSelectedContinueKey,
    resumeNotice,
    setResumeNotice,
    answers,
    setAnswers,
    selectedModelKey,
    setSelectedModelKey,
    selectedRuntimeMode,
    setSelectedRuntimeMode,
    useWorktree,
    setUseWorktree,
    isBusy,
    setIsBusy,
    error,
    setError,
  };
}

function useApplyContinueOptions(
  setContinueOptions: ReturnType<typeof useT3RunRawState>["setContinueOptions"],
  setSelectedContinueKey: ReturnType<typeof useT3RunRawState>["setSelectedContinueKey"],
) {
  return useCallback(
    (options: readonly T3ContinueModelOption[] | undefined) => {
      const next = options ? [...options] : [];
      setContinueOptions(next);
      setSelectedContinueKey((prev) => defaultContinueKey(next, prev));
    },
    [setContinueOptions, setSelectedContinueKey],
  );
}

export function useTaskT3RunController(props: TaskT3SectionProps) {
  const raw = useT3RunRawState(props.initialRun);
  const { setRun, setPendingRequestId, setPendingQuestions, setIsRequestUnknown, setStopReason, setError } = raw;
  const onTaskUpdatedRef = useLatestRef(props.onTaskUpdated);
  const applyContinueOptions = useApplyContinueOptions(raw.setContinueOptions, raw.setSelectedContinueKey);

  const applyLiveRun = useCallback(
    (live: T3TaskRunLiveResponse) => {
      setRun(live.run);
      setPendingRequestId(live.pendingRequestId);
      setPendingQuestions(live.pendingQuestions);
      setIsRequestUnknown(live.pendingRequestUnreadable === true);
      setStopReason(live.stopReason);
      applyContinueOptions(live.continueOptions);
      if (live.task) onTaskUpdatedRef.current?.(live.task);
    },
    [
      applyContinueOptions,
      onTaskUpdatedRef,
      setIsRequestUnknown,
      setPendingQuestions,
      setPendingRequestId,
      setRun,
      setStopReason,
    ],
  );

  const applyLiveRunRef = useLatestRef(applyLiveRun);

  const refreshRunStatus = useCallback(
    async (signal?: AbortSignal) => {
      try {
        applyLiveRun(await fetchTaskT3Run(props.task.id, signal));
      } catch (err) {
        if (!signal?.aborted) setError(err instanceof Error ? err.message : "Could not check T3 thread status.");
      }
    },
    [applyLiveRun, props.task.id, setError],
  );

  return {
    ...raw,
    onTaskUpdatedRef,
    applyContinueOptions,
    applyLiveRun,
    applyLiveRunRef,
    refreshRunStatus,
  };
}

export type T3RunState = ReturnType<typeof useTaskT3RunController>;

function useT3RealtimeBinding(
  taskId: string,
  state: T3RunState,
  rootGuard: ReturnType<typeof useRootCheckoutGuard>,
): void {
  useTaskT3Realtime({
    taskId,
    currentRunState: state.run?.state,
    pendingRequestId: state.pendingRequestId,
    pendingQuestions: state.pendingQuestions,
    rootBusyRun: rootGuard.rootBusyRun,
    setRootBusyRun: rootGuard.setRootBusyRun,
    handlers: {
      applyLiveRun: state.applyLiveRun,
      refreshRunStatus: state.refreshRunStatus,
      clearPendingQuestions: () => {
        state.setPendingRequestId(undefined);
        state.setPendingQuestions([]);
        state.setAnswers({});
      },
      setRun: state.setRun,
      setResumeNotice: state.setResumeNotice,
    },
  });
}

function deriveT3LaunchGate({
  task,
  project,
  hasUnfinishedDependencies,
  initial,
}: {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly hasUnfinishedDependencies: boolean;
  readonly initial: ReturnType<typeof useInitialT3Load>;
}) {
  const isDone = task.status === "done" || task.status === "archived";
  const isConnected = Boolean(initial.connection?.connected);
  const isMapped = Boolean(initial.mapping);
  const gateReason = computeLaunchGateReason({
    isAwaitingApproval: task.pendingApproval === true,
    hasUnfinishedDependencies,
    isDone,
    isConnected,
    isMapped,
    projectLabel: project?.name ?? task.projectId,
  });
  return { isDone, gateReason, showSettingsLink: !isConnected || !isMapped };
}

/** Reports the run to the comment box, and whether it waits on something only T3 can answer (#BIT-394). */
function useReportT3Context(
  onT3ContextChange: TaskT3SectionProps["onT3ContextChange"],
  { run, pendingRequestId, pendingQuestions }: T3RunState,
  capabilities: T3ModelCapability[],
) {
  useEffect(() => {
    const isWaiting = run?.state === "waiting_for_approval";
    const hasPermissionRequest = !pendingRequestId || pendingQuestions.length === 0;
    onT3ContextChange?.({ run, capabilities, ...(isWaiting ? { hasPermissionRequest } : {}) });
  }, [onT3ContextChange, run, capabilities, pendingRequestId, pendingQuestions]);
}

export function useTaskT3DerivedModel(props: TaskT3SectionProps, state: T3RunState) {
  const { task, project, projects, storage, hasUnfinishedDependencies, onT3ContextChange } = props;
  const { levels, setProfile: publishProfile } = useRunProfiles();

  const initial = useInitialT3Load({
    taskId: task.id,
    projectId: task.projectId,
    applyContinueOptions: state.applyContinueOptions,
    applyLiveRunRef: state.applyLiveRunRef,
  });
  const { runProfile, setRunProfile } = useTaskRunProfileState(task.id, state.run?.state, state.run?.levelKey);

  const handleRunProfileChange = useCallback(
    (res: TaskRunProfileResponse) => {
      setRunProfile(res);
      publishProfile(task.id, res.profile);
    },
    [publishProfile, setRunProfile, task.id],
  );

  useReportT3Context(onT3ContextChange, state, initial.capabilities);

  const waitingForTaskId = state.run?.state === "waiting_subagent" ? state.run.waitingForTaskId : undefined;
  const waitingChild = useWaitingChildLookup(waitingForTaskId, storage, project, projects);

  const t3ProjectId = initial.mapping?.t3ProjectId;
  const canLookUpRootRuns =
    !state.useWorktree && Boolean(initial.connection?.connected && !initial.connection.expired) && Boolean(t3ProjectId);
  const rootGuard = useRootCheckoutGuard(canLookUpRootRuns, t3ProjectId, task.id);

  useT3RealtimeBinding(task.id, state, rootGuard);

  const { isDone, gateReason, showSettingsLink } = deriveT3LaunchGate({
    task,
    project,
    hasUnfinishedDependencies,
    initial,
  });

  return {
    levels,
    capabilities: initial.capabilities,
    isLoading: initial.isLoading,
    runProfile,
    handleRunProfileChange,
    waitingChild,
    visibleRootBusyRun: rootGuard.visibleRootBusyRun,
    isDone,
    gateReason,
    showSettingsLink,
  };
}
