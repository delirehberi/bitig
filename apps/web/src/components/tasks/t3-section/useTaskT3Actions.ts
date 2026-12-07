import type { RefObject, SyntheticEvent } from "react";
import type {
  AgentRun,
  T3ContinueModelOption,
  T3PendingQuestion,
  T3RuntimeMode,
  T3WorkspaceStrategy,
  Task,
} from "@bitig/core";
import { dispatchRealtimeEvent } from "../../../hooks/useRealtime";
import {
  continueTaskT3Run,
  dispatchTaskT3Run,
  respondToTaskT3PendingRequest,
  resumeTaskT3Run,
  startTaskT3Run,
  stopTaskT3Run,
} from "../../../services/t3";
import { parseSelectedModelKey } from "./t3-section-helpers";

export interface T3ActionStateBindings {
  readonly taskId: string;
  readonly run: AgentRun | null;
  readonly useWorktree: boolean;
  readonly selectedModelKey: string;
  readonly selectedRuntimeMode: "" | T3RuntimeMode;
  readonly pendingRequestId: string | undefined;
  readonly answers: Readonly<Record<string, string>>;
  readonly onTaskUpdated: ((task: Task) => void) | undefined;
  readonly onTaskUpdatedRef: RefObject<((task: Task) => void) | undefined>;
  readonly setRun: (run: AgentRun | null) => void;
  readonly setPendingRequestId: (id: string | undefined) => void;
  readonly setPendingQuestions: (questions: T3PendingQuestion[]) => void;
  readonly setStopReason: (reason: string | undefined) => void;
  readonly setAnswers: (answers: Record<string, string>) => void;
  readonly setResumeNotice: (notice: string | null) => void;
  readonly setIsBusy: (busy: boolean) => void;
  readonly setError: (error: string | null) => void;
  readonly applyContinueOptions: (options: readonly T3ContinueModelOption[] | undefined) => void;
}

async function runGuardedAction(
  bindings: Pick<T3ActionStateBindings, "setIsBusy" | "setError" | "setResumeNotice">,
  clearNotice: boolean,
  fallbackError: string,
  fn: () => Promise<void>,
) {
  bindings.setIsBusy(true);
  bindings.setError(null);
  if (clearNotice) bindings.setResumeNotice(null);
  try {
    await fn();
  } catch (err) {
    bindings.setError(err instanceof Error ? err.message : fallbackError);
  } finally {
    bindings.setIsBusy(false);
  }
}

function buildLifecycleActions(b: T3ActionStateBindings) {
  async function handleStartInT3() {
    await runGuardedAction(b, true, "Could not start T3 thread.", async () => {
      const workspaceStrategy: T3WorkspaceStrategy = b.useWorktree ? "worktree" : "root";
      const { providerInstanceId, model } = parseSelectedModelKey(b.selectedModelKey);
      const launched = await startTaskT3Run(b.taskId, {
        workspaceStrategy,
        ...(providerInstanceId ? { providerInstanceId } : {}),
        ...(model ? { model } : {}),
        ...(b.selectedRuntimeMode ? { runtimeMode: b.selectedRuntimeMode } : {}),
      });
      b.setRun(launched.run);
      b.setStopReason(undefined);
      b.applyContinueOptions([]);
      b.onTaskUpdated?.(launched.task);
    });
  }

  /** Starts the task again one level above the failed run's; the stored profile keeps its level. */
  async function handleRetryNextLevel(levelKey: string) {
    await runGuardedAction(b, true, "Could not retry on the next level up.", async () => {
      const launched = await startTaskT3Run(b.taskId, {
        workspaceStrategy: b.run?.workspaceStrategy ?? "worktree",
        level: levelKey,
      });
      b.setRun(launched.run);
      b.setStopReason(undefined);
      b.applyContinueOptions([]);
      b.onTaskUpdated?.(launched.task);
    });
  }

  async function handleDispatchRun() {
    await runGuardedAction(b, false, "Could not dispatch queued T3 thread.", async () => {
      const updated = await dispatchTaskT3Run(b.taskId);
      b.setRun(updated.run);
      b.setPendingRequestId(updated.pendingRequestId);
      b.setPendingQuestions(updated.pendingQuestions);
      b.setStopReason(updated.stopReason);
      b.applyContinueOptions(updated.continueOptions);
    });
  }

  async function handleStopRun() {
    await runGuardedAction(b, false, "Could not stop T3 thread.", async () => {
      const updated = await stopTaskT3Run(b.taskId);
      b.setRun(updated.run);
      b.applyContinueOptions(updated.continueOptions);
    });
  }

  return { handleStartInT3, handleRetryNextLevel, handleDispatchRun, handleStopRun };
}

async function handleRespondQuestions(b: T3ActionStateBindings, e: SyntheticEvent<HTMLFormElement>) {
  e.preventDefault();
  const requestId = b.pendingRequestId;
  if (!requestId) return;
  await runGuardedAction(b, false, "Could not submit answer to T3.", async () => {
    const updated = await respondToTaskT3PendingRequest(b.taskId, {
      requestId,
      answers: b.answers,
    });
    b.setRun(updated.run);
    b.setPendingRequestId(undefined);
    b.setPendingQuestions([]);
    b.setStopReason(undefined);
    b.setAnswers({});
    b.applyContinueOptions(updated.continueOptions);
    if (updated.task) b.onTaskUpdated?.(updated.task);
    if (updated.run) dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
  });
}

function buildRecoveryActions(b: T3ActionStateBindings) {
  /** Tries `pickAvailableModel` right away on a paused or retry-waiting run (#BIT-301). */
  async function handleResumeNow() {
    await runGuardedAction(b, true, "Could not resume T3 run.", async () => {
      const result = await resumeTaskT3Run(b.taskId);
      b.setRun(result.run);
      b.applyContinueOptions(result.continueOptions);
      if (result.resumed) {
        b.setStopReason(undefined);
        if (result.run) dispatchRealtimeEvent({ type: "agent_run.updated", run: result.run });
      } else {
        b.setResumeNotice(result.message ?? "All eligible providers are still unavailable.");
      }
    });
  }

  /** Continues a paused or stopped run on a confirmed model at the same level or above (#BIT-301). */
  async function handleContinueOn(option: T3ContinueModelOption) {
    await runGuardedAction(b, true, "Could not continue T3 run.", async () => {
      const updated = await continueTaskT3Run(b.taskId, {
        providerInstanceId: option.providerInstanceId,
        model: option.model,
        ...(option.options && option.options.length > 0 ? { options: [...option.options] } : {}),
      });
      b.setRun(updated.run);
      b.setPendingRequestId(updated.pendingRequestId);
      b.setPendingQuestions(updated.pendingQuestions);
      b.setStopReason(updated.stopReason);
      b.applyContinueOptions(updated.continueOptions);
      if (updated.task) b.onTaskUpdatedRef.current?.(updated.task);
      if (updated.run) dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
    });
  }

  return {
    handleResumeNow,
    handleContinueOn,
    handleRespondQuestions: (e: SyntheticEvent<HTMLFormElement>) => handleRespondQuestions(b, e),
  };
}

export function createTaskT3Actions(bindings: T3ActionStateBindings) {
  return {
    ...buildLifecycleActions(bindings),
    ...buildRecoveryActions(bindings),
  };
}
