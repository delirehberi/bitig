import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  GitBranch,
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  TrendingUp,
  Square,
  Terminal,
} from "lucide-react";
import { isActiveAgentRunState, taskCode, T3PullRequestUrlSchema, T3_SHORT_SHA_LENGTH } from "@bitig/core";
import type {
  AgentRun,
  Project,
  RunNotificationLevel,
  StorageProvider,
  T3ConnectionStatus,
  T3ContinueModelOption,
  T3ModelCapability,
  T3PendingQuestion,
  T3ProjectMapping,
  T3RuntimeMode,
  T3WorkspaceStrategy,
  Task,
} from "@bitig/core";
import { dispatchRealtimeEvent, useRealtimeEvent } from "../../hooks/useRealtime";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "./t3-run-state";
import { Link } from "../../routing/Link";
import { hrefFor, taskHref, useLocationHref } from "../../routing/router";
import {
  continueTaskT3Run,
  dispatchTaskT3Run,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3ProjectMappings,
  fetchT3Runs,
  fetchTaskT3Run,
  respondToTaskT3PendingRequest,
  resumeTaskT3Run,
  startTaskT3Run,
  stopTaskT3Run,
} from "../../services/t3";
import { fetchTaskRunProfile, type TaskRunProfileResponse } from "../../services/run-orchestration";
import { useRunProfiles } from "../../domain/run-profiles";
import { RunLevelChip } from "./RunLevelChip";
import { RunNotificationLevelToggle } from "./RunNotificationLevelToggle";
import { RailSectionToggle } from "./RailSectionToggle";
import { TaskRunProfileControl } from "./TaskRunProfileControl";
import { ApprovalGatesSettings } from "./ApprovalGatesSettings";
import { TaskRunBanner, type TaskRunBannerAction } from "./TaskRunBanner";
import { RunLogDrawer } from "./run-log/RunLogDrawer";
import { TaskRunProviderHistory } from "./TaskRunProviderHistory";
import { describeRunFailover, formatFailoverProviderName, formatLocalResetTime } from "./run-failover-labels";
import { describeResolvedSelection } from "./run-profile-labels";
import { formatRunElapsed } from "./t3-run-usage";

interface TaskT3SectionProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly projects?: readonly Project[] | undefined;
  readonly storage?: StorageProvider | undefined;
  readonly hasUnfinishedDependencies: boolean;
  readonly initialRun?: AgentRun | null | undefined;
  readonly onTaskUpdated?: ((task: Task) => void) | undefined;
  /** Reports the task's run and the T3 model list, so the comment box can switch models (#BIT-119). */
  readonly onT3ContextChange?: ((context: { run: AgentRun | null; capabilities: T3ModelCapability[] }) => void) | undefined;
  /** When provided, renders the run-header notification toggle next to the T3 run chip (#BIT-290). */
  readonly onNotificationLevelChange?: ((level: RunNotificationLevel | null) => unknown) | undefined;
}

const MODEL_KEY_SEPARATOR = "::";
/** The Start in T3 picker's first option: no one-run override, the resolved model (or T3's default) applies. */
const USE_RESOLVED_MODEL = "";

function selectionKey(selection: { readonly providerInstanceId: string; readonly model: string }): string {
  return `${selection.providerInstanceId}${MODEL_KEY_SEPARATOR}${selection.model}`;
}

function defaultContinueKey(options: readonly T3ContinueModelOption[], currentKey: string): string {
  if (currentKey && options.some((option) => selectionKey(option) === currentKey)) {
    return currentKey;
  }
  const preferred = options.find((option) => option.available) ?? options[0];
  return preferred ? selectionKey(preferred) : "";
}

interface WaitingChildDetails {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title?: string | undefined;
}

/**
 * Elapsed time for a finished run (#BIT-163). Shows "not reported" when T3 gave no timing, and nothing
 * while the run is still active.
 */
function RunUsageRow({ run }: { readonly run: AgentRun }) {
  if (isActiveAgentRunState(run.state)) return null;
  return (
    <div
      data-testid="t3-run-usage"
      className="flex flex-wrap items-center gap-2 rounded-md border border-rule bg-paper px-2.5 py-1.5 text-2xs text-ink-2"
    >
      <span>
        Elapsed{" "}
        <span className="font-mono text-ink">
          {run.elapsedMs !== undefined ? formatRunElapsed(run.elapsedMs) : "not reported"}
        </span>
      </span>
    </div>
  );
}

export function TaskT3Section({
  task,
  project,
  projects,
  storage,
  hasUnfinishedDependencies,
  initialRun,
  onTaskUpdated,
  onT3ContextChange,
  onNotificationLevelChange,
}: TaskT3SectionProps) {
  const locationHref = useLocationHref();
  const [run, setRun] = useState<AgentRun | null>(initialRun ?? null);
  const [pendingRequestId, setPendingRequestId] = useState<string | undefined>(undefined);
  const [pendingQuestions, setPendingQuestions] = useState<T3PendingQuestion[]>([]);
  const [stopReason, setStopReason] = useState<string | undefined>(undefined);
  const [continueOptions, setContinueOptions] = useState<T3ContinueModelOption[]>([]);
  const [selectedContinueKey, setSelectedContinueKey] = useState("");
  const [resumeNotice, setResumeNotice] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [connection, setConnection] = useState<T3ConnectionStatus | null>(null);
  const [mapping, setMapping] = useState<T3ProjectMapping | undefined>(undefined);
  const [capabilities, setCapabilities] = useState<T3ModelCapability[]>([]);
  /** A one-run model override picked in Start in T3; never stored on the task's run profile (#BIT-188). */
  const [selectedModelKey, setSelectedModelKey] = useState(USE_RESOLVED_MODEL);
  /** The task's run profile and the model a launch resolves to; `null` when unknown (e.g. local mode). */
  const [runProfile, setRunProfile] = useState<TaskRunProfileResponse | null>(null);
  const { levels, setProfile: publishProfile } = useRunProfiles();
  const [selectedRuntimeMode, setSelectedRuntimeMode] = useState<"" | T3RuntimeMode>("");
  const [useWorktree, setUseWorktree] = useState(true);
  const [sectionOpen, setSectionOpen] = useState(false);
  const [runProfileOpen, setRunProfileOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runLogOpen, setRunLogOpen] = useState(false);
  /** Another task's active root-checkout run, looked up while the worktree box is unchecked (#BIT-134). */
  const [rootBusyRun, setRootBusyRun] = useState<AgentRun | null>(null);
  /** Child task details when this umbrella session is in `waiting_subagent` (#BIT-141). */
  const [waitingChild, setWaitingChild] = useState<WaitingChildDetails | null>(null);

  const onTaskUpdatedRef = useRef(onTaskUpdated);
  useEffect(() => {
    onTaskUpdatedRef.current = onTaskUpdated;
  }, [onTaskUpdated]);

  const applyContinueOptions = useCallback((options: readonly T3ContinueModelOption[] | undefined) => {
    const next = options ? [...options] : [];
    setContinueOptions(next);
    setSelectedContinueKey((prev) => defaultContinueKey(next, prev));
  }, []);

  const refreshRunStatus = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const live = await fetchTaskT3Run(task.id, signal);
        setRun(live.run);
        setPendingRequestId(live.pendingRequestId);
        setPendingQuestions(live.pendingQuestions);
        setStopReason(live.stopReason);
        applyContinueOptions(live.continueOptions);
        if (live.task) {
          onTaskUpdatedRef.current?.(live.task);
        }
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : "Could not check T3 thread status.");
      }
    },
    [applyContinueOptions, task.id],
  );

  useEffect(() => {
    const controller = new AbortController();

    const runPromise = fetchTaskT3Run(task.id, controller.signal)
      .then((liveRun) => {
        if (controller.signal.aborted) return;
        setRun(liveRun.run);
        setPendingRequestId(liveRun.pendingRequestId);
        setPendingQuestions(liveRun.pendingQuestions);
        setStopReason(liveRun.stopReason);
        applyContinueOptions(liveRun.continueOptions);
        if (liveRun.task) {
          onTaskUpdatedRef.current?.(liveRun.task);
        }
      })
      .catch(() => undefined);

    const connPromise = Promise.all([
      fetchT3Connection(controller.signal, { taskId: task.id }).catch(
        (): T3ConnectionStatus => ({ connected: false }),
      ),
      fetchT3ProjectMappings(controller.signal).catch(
        (): T3ProjectMapping[] => [],
      ),
    ]).then(async ([conn, mappings]) => {
      const caps =
        conn.connected && !conn.expired
          ? await fetchT3Capabilities(controller.signal, { taskId: task.id }).catch(
              (): T3ModelCapability[] => [],
            )
          : [];
      if (controller.signal.aborted) return;
      setConnection(conn);
      setMapping(mappings.find((m) => m.projectId === task.projectId));

      if (conn.connected && !conn.expired) {
        setCapabilities(caps);
      }
    });

    void Promise.all([runPromise, connPromise]).finally(() => {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    });

    return () => {
      controller.abort();
    };
  }, [applyContinueOptions, task.id, task.projectId]);

  const runState = run?.state;
  const runLevelKey = run?.levelKey;
  // Reload when the run changes state, since "Retry on the next level up" is offered only after a failure.
  useEffect(() => {
    const controller = new AbortController();
    fetchTaskRunProfile(task.id, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setRunProfile(res);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        // Without a run profile the section works as before: the model picker starts at T3's default.
        console.warn("Could not load the task's run profile", err);
      });
    return () => {
      controller.abort();
    };
  }, [task.id, runState, runLevelKey]);

  const handleRunProfileChange = useCallback(
    (res: TaskRunProfileResponse) => {
      setRunProfile(res);
      publishProfile(task.id, res.profile);
    },
    [publishProfile, task.id],
  );

  useEffect(() => {
    onT3ContextChange?.({ run, capabilities });
  }, [onT3ContextChange, run, capabilities]);

  const waitingForTaskId = run?.state === "waiting_subagent" ? run.waitingForTaskId : undefined;

  useEffect(() => {
    // Rendering already scopes cached child details to the current waiting task ID.
    if (!waitingForTaskId) return;
    const controller = new AbortController();

    const childTaskRequest = storage
      ? storage.getTask(waitingForTaskId, { signal: controller.signal }).catch(() => null)
      : Promise.resolve(null);
    void childTaskRequest.then((childTask) => {
      if (controller.signal.aborted) return;
      const childProject = childTask
        ? childTask.projectId === project?.id
          ? project
          : projects?.find((p) => p.id === childTask.projectId)
        : undefined;
      const code = childTask ? taskCode(childTask, childProject) : undefined;
      setWaitingChild({
        taskId: waitingForTaskId,
        ...(code ? { code } : {}),
        ...(childTask?.title ? { title: childTask.title } : {}),
      });
    });

    return () => {
      controller.abort();
    };
  }, [waitingForTaskId, storage, project, projects]);

  const t3ProjectId = mapping?.t3ProjectId;
  const canLookUpRootRuns = !useWorktree && Boolean(connection?.connected && !connection.expired) && Boolean(t3ProjectId);

  // Only meaningful while the lookup applies; a result from an earlier lookup is ignored otherwise.
  const visibleRootBusyRun = canLookUpRootRuns ? rootBusyRun : null;

  // Warn before launch when the root checkout is taken. The server still enforces the rule, so a
  // failed lookup only hides the warning instead of blocking the launch.
  useEffect(() => {
    if (!canLookUpRootRuns) return;
    const controller = new AbortController();
    fetchT3Runs(controller.signal)
      .then(({ runs }) => {
        if (controller.signal.aborted) return;
        setRootBusyRun(
          runs.find(
            (r) =>
              r.taskId !== task.id &&
              r.t3ProjectId === t3ProjectId &&
              r.workspaceStrategy === "root" &&
              isActiveAgentRunState(r.state),
          ) ?? null,
        );
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Could not check T3 sessions in the project root", err);
        setRootBusyRun(null);
      });
    return () => {
      controller.abort();
    };
  }, [canLookUpRootRuns, t3ProjectId, task.id]);

  useRealtimeEvent((event) => {
    if (event.type !== "agent_run.updated") return;
    if (event.run.taskId === task.id) {
      const prevState = run?.state;
      setRun(event.run);
      if (event.run.state !== "limited") {
        setResumeNotice(null);
      }
      if (
        (event.run.state === "waiting_for_approval" ||
          event.run.state === "limited" ||
          event.run.state === "failed" ||
          event.run.state === "stopped") &&
        prevState !== event.run.state
      ) {
        void refreshRunStatus();
      } else if (
        event.run.state !== "waiting_for_approval" &&
        (pendingRequestId !== undefined || pendingQuestions.length > 0)
      ) {
        setPendingRequestId(undefined);
        setPendingQuestions([]);
        setAnswers({});
      }
    }
    if (rootBusyRun?.threadId === event.run.threadId && !isActiveAgentRunState(event.run.state)) {
      setRootBusyRun(null);
    }
  });

  const isDone = task.status === "done" || task.status === "archived";
  const isAwaitingApproval = task.pendingApproval === true;
  const isConnected = Boolean(connection?.connected);
  const isMapped = Boolean(mapping);

  const resolvedSelection = runProfile?.resolved.selection;
  const resolvedModelLabel = resolvedSelection
    ? capabilities.find((cap) => selectionKey(cap) === selectionKey(resolvedSelection))?.label
    : undefined;

  let gateReason: string | null = null;
  if (isAwaitingApproval) {
    gateReason = "Approve this task before starting it in T3.";
  } else if (hasUnfinishedDependencies && !isDone) {
    gateReason = "Finish blocking dependencies before starting this task in T3.";
  } else if (!isConnected) {
    gateReason = "Connect a T3 Code host in Settings to launch threads.";
  } else if (!isMapped) {
    gateReason = `Map project "${project?.name ?? task.projectId}" to a T3 project in Settings first.`;
  }

  async function handleStartInT3() {
    setIsBusy(true);
    setError(null);
    setResumeNotice(null);
    try {
      const workspaceStrategy: T3WorkspaceStrategy = useWorktree ? "worktree" : "root";
      let providerInstanceId: string | undefined;
      let model: string | undefined;
      if (selectedModelKey !== USE_RESOLVED_MODEL) {
        const [prov, mod] = selectedModelKey.split(MODEL_KEY_SEPARATOR);
        if (prov && mod) {
          providerInstanceId = prov;
          model = mod;
        } else {
          model = selectedModelKey;
        }
      }

      const launched = await startTaskT3Run(task.id, {
        workspaceStrategy,
        ...(providerInstanceId ? { providerInstanceId } : {}),
        ...(model ? { model } : {}),
        ...(selectedRuntimeMode ? { runtimeMode: selectedRuntimeMode } : {}),
      });
      setRun(launched.run);
      setStopReason(undefined);
      applyContinueOptions([]);
      if (onTaskUpdated) {
        onTaskUpdated(launched.task);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start T3 thread.");
    } finally {
      setIsBusy(false);
    }
  }

  /** Starts the task again one level above the failed run's; the stored profile keeps its level. */
  async function handleRetryNextLevel(levelKey: string) {
    setIsBusy(true);
    setError(null);
    setResumeNotice(null);
    try {
      const launched = await startTaskT3Run(task.id, {
        workspaceStrategy: run?.workspaceStrategy ?? "worktree",
        level: levelKey,
      });
      setRun(launched.run);
      setStopReason(undefined);
      applyContinueOptions([]);
      onTaskUpdated?.(launched.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not retry on the next level up.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleDispatchRun() {
    setIsBusy(true);
    setError(null);
    try {
      const updated = await dispatchTaskT3Run(task.id);
      setRun(updated.run);
      setPendingRequestId(updated.pendingRequestId);
      setPendingQuestions(updated.pendingQuestions);
      setStopReason(updated.stopReason);
      applyContinueOptions(updated.continueOptions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not dispatch queued T3 thread.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleStopRun() {
    setIsBusy(true);
    setError(null);
    try {
      const updated = await stopTaskT3Run(task.id);
      setRun(updated.run);
      applyContinueOptions(updated.continueOptions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop T3 thread.");
    } finally {
      setIsBusy(false);
    }
  }

  /** Tries `pickAvailableModel` right away on a paused or retry-waiting run (#BIT-301). */
  async function handleResumeNow() {
    setIsBusy(true);
    setError(null);
    setResumeNotice(null);
    try {
      const result = await resumeTaskT3Run(task.id);
      setRun(result.run);
      applyContinueOptions(result.continueOptions);
      if (result.resumed) {
        setStopReason(undefined);
        if (result.run) {
          dispatchRealtimeEvent({ type: "agent_run.updated", run: result.run });
        }
      } else {
        setResumeNotice(result.message ?? "All eligible providers are still unavailable.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resume T3 run.");
    } finally {
      setIsBusy(false);
    }
  }

  /** Continues a paused or stopped run on a confirmed model at the same level or above (#BIT-301). */
  async function handleContinueOn(option: T3ContinueModelOption) {
    setIsBusy(true);
    setError(null);
    setResumeNotice(null);
    try {
      const updated = await continueTaskT3Run(task.id, {
        providerInstanceId: option.providerInstanceId,
        model: option.model,
        ...(option.options && option.options.length > 0 ? { options: [...option.options] } : {}),
      });
      setRun(updated.run);
      setPendingRequestId(updated.pendingRequestId);
      setPendingQuestions(updated.pendingQuestions);
      setStopReason(updated.stopReason);
      applyContinueOptions(updated.continueOptions);
      if (updated.task) {
        onTaskUpdatedRef.current?.(updated.task);
      }
      if (updated.run) {
        dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not continue T3 run.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRespondQuestions(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pendingRequestId) return;
    setIsBusy(true);
    setError(null);
    try {
      const updated = await respondToTaskT3PendingRequest(task.id, {
        requestId: pendingRequestId,
        answers,
      });
      setRun(updated.run);
      setPendingRequestId(undefined);
      setPendingQuestions([]);
      setStopReason(undefined);
      setAnswers({});
      applyContinueOptions(updated.continueOptions);
      if (updated.task) {
        onTaskUpdated?.(updated.task);
      }
      if (updated.run) {
        dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit answer to T3.");
    } finally {
      setIsBusy(false);
    }
  }

  const failoverSummary = describeRunFailover(run);
  const selectedContinueOption =
    continueOptions.find((option) => selectionKey(option) === selectedContinueKey) ??
    continueOptions.find((option) => option.available) ??
    continueOptions[0];
  const canContinueOn =
    Boolean(run) &&
    !isDone &&
    (run?.state === "limited" || run?.state === "failed" || run?.state === "stopped");
  const isLeasingFailover = Boolean(run?.providerHistory?.at(-1)?.leasing);
  const limitedBannerActions: TaskRunBannerAction[] | undefined =
    run?.state === "limited" && !isLeasingFailover
      ? [
          {
            id: "resume-now",
            label: "Resume now",
            variant: "primary",
            onClick: () => {
              void handleResumeNow();
            },
            disabled: isBusy || isDone,
          },
        ]
      : undefined;

  const continueOnControls =
    canContinueOn && selectedContinueOption ? (
      <div data-testid="t3-continue-on-controls" className="flex flex-wrap items-center gap-1.5">
        <label htmlFor="t3-continue-model" className="sr-only">
          Continue on model
        </label>
        <select
          id="t3-continue-model"
          aria-label="Continue on model"
          value={selectionKey(selectedContinueOption)}
          onChange={(e) => {
            setSelectedContinueKey(e.target.value);
          }}
          disabled={isBusy}
          className="rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink"
        >
          {continueOptions.map((option) => {
            const key = selectionKey(option);
            const providerName = formatFailoverProviderName(option.providerInstanceId, option.model);
            const unavailableLabel = option.unavailableStatus === "degraded" ? "degraded" : "limited";
            const unavailableHint = !option.available
              ? option.unavailableUntil
                ? ` (${unavailableLabel} until ${formatLocalResetTime(option.unavailableUntil)})`
                : ` (${unavailableLabel})`
              : "";
            return (
              <option key={key} value={key}>
                {providerName}: {option.model} · {option.levelLabel}
                {unavailableHint}
              </option>
            );
          })}
        </select>
        <button
          type="button"
          onClick={() => {
            void handleContinueOn(selectedContinueOption);
          }}
          disabled={isBusy}
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
        >
          Continue on {selectedContinueOption.model}
        </button>
      </div>
    ) : null;

  return (
    <section
      aria-labelledby="task-t3-heading"
      className="mb-5 flex flex-col gap-3 rounded-md border border-rule bg-paper-2 p-3.5"
    >
      <div>
        <h3 id="task-t3-heading" className="m-0">
          <RailSectionToggle
            expanded={sectionOpen}
            controlsId="task-t3-body"
            onToggle={() => {
              setSectionOpen((prev) => !prev);
            }}
          >
            <Terminal size={12} aria-hidden="true" />
            T3 Code Agent
          </RailSectionToggle>
        </h3>
      </div>

      <div id="task-t3-body" hidden={!sectionOpen} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RunLevelChip profile={runProfile?.profile} levels={levels} />

          {run && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                data-testid="t3-thread-chip"
                className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-2xs font-semibold ${STATE_BADGE_CLASSES[run.state]}`}
              >
                <span>
                  T3 thread · {STATE_LABELS[run.state]}
                  {run.model ? ` · ${run.model}` : ""}
                </span>
              </span>

              {onNotificationLevelChange && (
                <RunNotificationLevelToggle
                  placement="run-header"
                  size="xs"
                  value={task.runNotificationLevel}
                  projectDefault={project?.runNotificationLevel}
                  onChange={onNotificationLevelChange}
                />
              )}

              <button
                type="button"
                onClick={() => {
                  void refreshRunStatus();
                }}
                disabled={isBusy}
                aria-label="Refresh T3 thread status"
                className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-0.5 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
              >
                <RefreshCw size={11} aria-hidden="true" />
                Refresh
              </button>
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger"
          >
            <AlertTriangle size={13} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {runProfile && (
          <div>
            <RailSectionToggle
              expanded={runProfileOpen}
              controlsId="task-run-profile-body"
              onToggle={() => {
                setRunProfileOpen((prev) => !prev);
              }}
            >
              Run profile
            </RailSectionToggle>
            <div id="task-run-profile-body" hidden={!runProfileOpen} className="mt-2">
              <TaskRunProfileControl
                taskId={task.id}
                levels={levels}
                capabilities={capabilities}
                profile={runProfile.profile}
                routerEnabled={runProfile.routerEnabled}
                disabled={isBusy}
                onChange={handleRunProfileChange}
              />
            </div>
          </div>
        )}

        <ApprovalGatesSettings scope={{ kind: "task", id: task.id }} />

        {run ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-ink-3">
              <span>{run.model}</span>

              {isActiveAgentRunState(run.state) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {run.state === "queued" && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleDispatchRun();
                      }}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-paper px-2.5 py-1 text-2xs font-semibold text-accent-ink hover:bg-accent-soft disabled:opacity-50"
                    >
                      <Play size={11} aria-hidden="true" />
                      Dispatch now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void handleStopRun();
                    }}
                    disabled={isBusy}
                    className="inline-flex items-center gap-1 rounded-md border border-danger/40 bg-paper px-2.5 py-1 text-2xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50"
                  >
                    <Square size={11} aria-hidden="true" />
                    {run.state === "queued" ? "Cancel queued run" : "Stop thread"}
                  </button>
                </div>
              )}
            </div>

            {run.state === "queued" && (
              <div
                data-testid="t3-thread-queued"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/30 bg-accent-soft px-2.5 py-2 text-xs text-accent-ink"
              >
                <span>
                  Queued in D1 while the T3 host is offline or unreachable. It will dispatch once when the host reconnects.
                </span>
              </div>
            )}

            {failoverSummary && (
              <TaskRunBanner
                testId="t3-failover-banner"
                tone={failoverSummary.bannerTone}
                title={failoverSummary.bannerTitle}
                message={resumeNotice ?? failoverSummary.bannerMessage}
                actions={limitedBannerActions}
              >
                {run.state === "limited" && !isLeasingFailover ? continueOnControls : null}
              </TaskRunBanner>
            )}

            {(run.branch || run.headSha || run.diffStat || run.pullRequestUrls?.length) ? (
              <div
                data-testid="t3-git-metadata"
                className="flex flex-wrap items-center gap-2 rounded-md border border-rule bg-paper px-2.5 py-1.5 text-2xs text-ink-2"
              >
                {run.branch && (
                  <span className="inline-flex items-center gap-1 rounded bg-paper-2 px-1.5 py-0.5 font-mono font-medium text-ink break-all">
                    <GitBranch size={12} aria-hidden="true" className="shrink-0 text-accent-ink" />
                    {run.branch}
                  </span>
                )}
                {run.headSha && (
                  <code
                    title={run.headSha}
                    className="inline-flex items-center gap-1 rounded bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2"
                  >
                    {run.headSha.slice(0, T3_SHORT_SHA_LENGTH)}
                  </code>
                )}
                {run.diffStat && (
                  <span
                    title="Tracked changes in the working tree or latest task commit; excludes untracked files"
                    className="inline-flex items-center gap-1 rounded bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2"
                  >
                    {run.diffStat.filesChanged} files changed · +{run.diffStat.insertions} / −{run.diffStat.deletions}
                  </span>
                )}
                {[...new Set(run.pullRequestUrls ?? [])].filter((url) => T3PullRequestUrlSchema.safeParse(url).success).map((url) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded bg-accent-soft px-1.5 py-0.5 font-medium text-accent-ink hover:underline break-all"
                  >
                    {url}<ExternalLink size={11} aria-hidden="true" />
                  </a>
                ))}
              </div>
            ) : null}
            <RunUsageRow run={run} />
            <button
              type="button"
              onClick={() => { setRunLogOpen(true); }}
              aria-haspopup="dialog"
              aria-expanded={runLogOpen}
              className="self-start rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs font-medium text-ink-2 transition-colors hover:text-ink"
            >
              Run log
            </button>
            {runLogOpen && (
              <RunLogDrawer
                taskId={task.id}
                checklist={task.checklist}
                onClose={() => { setRunLogOpen(false); }}
              />
            )}
            <TaskRunProviderHistory history={run.providerHistory} />

            {run.state === "waiting_subagent" && run.waitingForTaskId && (
              <div
                data-testid="t3-thread-waiting-subagent"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/30 bg-accent-soft px-2.5 py-2 text-xs text-accent-ink"
              >
                <span className="flex flex-wrap items-baseline gap-1.5">
                  <span>Waiting for subagent task</span>
                  <Link
                    href={taskHref(
                      (waitingChild?.taskId === run.waitingForTaskId ? waitingChild.code : undefined) ??
                        run.waitingForTaskId,
                      locationHref,
                    )}
                    className="inline-flex items-baseline gap-1 font-semibold underline"
                  >
                    <span className="font-mono">
                      {waitingChild?.taskId === run.waitingForTaskId && waitingChild.code
                        ? `#${waitingChild.code}`
                        : run.waitingForTaskId}
                    </span>
                    {waitingChild?.taskId === run.waitingForTaskId && waitingChild.title && (
                      <span>{waitingChild.title}</span>
                    )}
                  </Link>
                </span>
              </div>
            )}

            {pendingQuestions.length > 0 && pendingRequestId && (
              <form
                onSubmit={(e) => {
                  void handleRespondQuestions(e);
                }}
                className="flex flex-col gap-2.5 rounded-md border border-danger/30 bg-paper p-3"
              >
                <p className="m-0 text-xs font-semibold text-danger">
                  T3 thread is waiting for your input:
                </p>
                {pendingQuestions.map((q) => {
                  const inputId = `t3-pending-q-${q.id}`;
                  return (
                    <div key={q.id} className="flex flex-col gap-1">
                      <label htmlFor={inputId} className="text-xs font-medium text-ink">
                        {q.header ? `${q.header}: ` : ""}
                        {q.question}
                      </label>
                      {q.options && q.options.length > 0 ? (
                        <select
                          id={inputId}
                          value={answers[q.id] ?? ""}
                          onChange={(e) => {
                            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }));
                          }}
                          required
                          className="rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink"
                        >
                          <option value="">Select an answer…</option>
                          {q.options.map((opt) => (
                            <option key={opt.label} value={opt.label}>
                              {opt.label}
                              {opt.description ? ` — ${opt.description}` : ""}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={inputId}
                          type="text"
                          required
                          value={answers[q.id] ?? ""}
                          onChange={(e) => {
                            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }));
                          }}
                          placeholder="Type your response…"
                          className="rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink"
                        />
                      )}
                    </div>
                  );
                })}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper hover:bg-accent-ink disabled:opacity-50"
                  >
                    <Send size={12} aria-hidden="true" />
                    Submit answer
                  </button>
                </div>
              </form>
            )}

            {run.state === "waiting_for_approval" && pendingQuestions.length === 0 && (
              <p className="m-0 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-2xs text-danger">
                The thread is waiting for a tool approval or input in T3 Code.
              </p>
            )}

            {(run.state === "failed" || run.state === "stopped") && stopReason && (
              <TaskRunBanner
                testId="t3-thread-stop-reason"
                tone="danger"
                title={stopReason}
              >
                {continueOnControls}
              </TaskRunBanner>
            )}

            {(run.state === "failed" || run.state === "stopped") && !stopReason && continueOnControls && (
              <TaskRunBanner
                testId="t3-continue-banner"
                tone="info"
                title="Continue on another model"
                message="Pick a confirmed model at the same level or above to continue this run."
              >
                {continueOnControls}
              </TaskRunBanner>
            )}

            {runProfile?.nextLevelUp && !isActiveAgentRunState(run.state) && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                <button
                  type="button"
                  onClick={() => {
                    if (runProfile.nextLevelUp) void handleRetryNextLevel(runProfile.nextLevelUp.key);
                  }}
                  disabled={isBusy || isDone}
                  className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-paper px-2.5 py-1 text-2xs font-semibold text-accent-ink hover:bg-accent-soft disabled:opacity-50"
                >
                  <TrendingUp size={11} aria-hidden="true" />
                  Retry on the next level up ({runProfile.nextLevelUp.label})
                </button>
              </div>
            )}

            {run.state !== "offline" && (
              <p className="m-0 flex items-center gap-1.5 text-2xs text-ink-3">
                <MessageSquare size={12} aria-hidden="true" className="shrink-0" />
                Add a comment to send the agent a follow-up.
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {gateReason ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
                <span>{gateReason}</span>
                {(!isConnected || !isMapped) && (
                  <Link
                    href={hrefFor({ name: "settings" })}
                    className="text-xs font-semibold text-accent-ink underline"
                  >
                    Open Settings
                  </Link>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={useWorktree}
                    onChange={(e) => {
                      setUseWorktree(e.target.checked);
                    }}
                  />
                  <GitBranch size={12} aria-hidden="true" />
                  <span>Isolated git worktree</span>
                </label>

                <select
                  aria-label="T3 permission scope"
                  value={selectedRuntimeMode}
                  onChange={(e) => {
                    setSelectedRuntimeMode(e.target.value as "" | T3RuntimeMode);
                  }}
                  className="rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink"
                >
                  <option value="">Default permissions</option>
                  <option value="approval-required">Approval required</option>
                  <option value="auto-accept-edits">Auto-accept edits</option>
                  <option value="auto">Auto</option>
                  <option value="full-access">Full access</option>
                </select>

                {capabilities.length > 0 && (
                  <select
                    aria-label="T3 model"
                    value={selectedModelKey}
                    onChange={(e) => {
                      setSelectedModelKey(e.target.value);
                    }}
                    className="rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink"
                  >
                    <option value={USE_RESOLVED_MODEL}>
                      {resolvedSelection ? `${resolvedModelLabel ?? resolvedSelection.model} (resolved)` : "Default T3 model"}
                    </option>
                    {capabilities.map((cap) => {
                      const key = selectionKey(cap);
                      // The resolved model is the first option already; listing it twice would make picking it look like an override.
                      if (resolvedSelection && key === selectionKey(resolvedSelection)) return null;
                      return (
                        <option key={key} value={key}>
                          {cap.displayName ? `${cap.displayName}: ` : ""}
                          {cap.label ?? cap.model}
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>
            )}

            {!gateReason && runProfile && (
              <p data-testid="t3-model-source" className="m-0 text-2xs text-ink-3">
                {selectedModelKey === USE_RESOLVED_MODEL
                  ? describeResolvedSelection(runProfile.resolved, levels)
                  : "One-run override: the task's run profile is unchanged."}
                {selectedModelKey === USE_RESOLVED_MODEL && runProfile.resolved.skippedReason
                  ? ` (${runProfile.resolved.skippedReason})`
                  : ""}
              </p>
            )}

            {!gateReason && visibleRootBusyRun && (
              <div role="status" className="flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
                <AlertTriangle size={12} aria-hidden="true" />
                <span>
                  Another task&apos;s T3 session is active in this project&apos;s root checkout. Use an
                  isolated git worktree, or wait until it finishes.
                </span>
              </div>
            )}

            <div>
              <button
                type="button"
                disabled={
                  isLoading || isBusy || Boolean(gateReason) || isDone || visibleRootBusyRun !== null
                }
                onClick={() => {
                  void handleStartInT3();
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play size={13} aria-hidden="true" />
                Start in T3
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
