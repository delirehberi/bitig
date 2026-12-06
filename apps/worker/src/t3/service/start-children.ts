import { type AgentRunState, type ParallelSkipReason, type T3WorkspaceStrategy, taskCode } from "@bitig/core";
import { WorkQueueCapReachedError, WorkQueueHeldError } from "../../work-queue/dispatcher";
import { ProvidersUnavailableError } from "../provider-availability";
import { makeValidationIssue, type T3ServiceDeps } from "./deps";
import { launchTaskInT3 } from "./launch";
import { evaluateUmbrellaChildren } from "./umbrella-children";
import type { LaunchTaskInT3Result } from "./launch-target";

export interface StartReadyChildrenInput {
  parentTaskRef: string;
  max?: number | undefined;
  actor: string;
}

export interface StartedReadyChildSummary {
  taskId: string;
  code?: string | undefined;
  title: string;
  threadId: string;
  link?: string | undefined;
  state: AgentRunState;
  queued: boolean;
  workspaceStrategy: T3WorkspaceStrategy;
  providerInstanceId?: string | undefined;
  model?: string | undefined;
  level?: string | undefined;
}

export interface SkippedReadyChildSummary {
  taskId: string;
  code?: string | undefined;
  title: string;
  reason: ParallelSkipReason;
  detail: string;
  blockingTaskId?: string | undefined;
  blockingTaskCode?: string | undefined;
  overlappingPath?: string | undefined;
  providersUnavailable?: boolean | undefined;
  providersUnavailableUntil?: string | undefined;
}

export interface StartReadyChildrenResult {
  started: StartedReadyChildSummary[];
  skipped: SkippedReadyChildSummary[];
}

/**
 * Picks the next parallel-safe batch of child tasks for an umbrella task (tasks the umbrella
 * mentions or that depend on it), starts them in T3 with `workspaceStrategy: "worktree"` and their
 * resolved run profiles, and returns what started and why the rest were skipped (#BIT-189, #BIT-190).
 */
export async function startReadyChildrenInT3(
  deps: T3ServiceDeps,
  input: StartReadyChildrenInput,
): Promise<StartReadyChildrenResult> {
  const evaluated = await evaluateUmbrellaChildren(deps, input.parentTaskRef, { max: input.max });
  if (!evaluated.status.launchReadiness.ready) {
    makeValidationIssue(
      "parentTaskId",
      evaluated.status.launchReadiness.reason ?? "Umbrella task is not ready to launch child sessions.",
    );
  }

  const started: StartedReadyChildSummary[] = [];
  for (const picked of evaluated.picked) {
    let launched: LaunchTaskInT3Result;
    try {
      launched = await launchTaskInT3(deps, {
        taskRef: picked.id,
        parentTaskRef: evaluated.parentTask.id,
        workspaceStrategy: "worktree",
        actor: input.actor,
      });
    } catch (error) {
      if (!(error instanceof WorkQueueHeldError) && !(error instanceof ProvidersUnavailableError)) throw error;
      const heldTask = await deps.storage.getTask(picked.id);
      evaluated.skipped.push({
        taskId: picked.id,
        title: heldTask?.title ?? picked.id,
        reason: error instanceof WorkQueueCapReachedError ? "cap_reached" : "blocked",
        detail: error instanceof ProvidersUnavailableError ? error.detail : error.message,
        ...(error instanceof ProvidersUnavailableError
          ? {
              providersUnavailable: true,
              ...(error.until ? { providersUnavailableUntil: error.until } : {}),
            }
          : {}),
      });
      continue;
    }
    const code = taskCode(launched.task, evaluated.projectById.get(launched.task.projectId));
    started.push({
      taskId: launched.task.id,
      ...(code ? { code } : {}),
      title: launched.task.title,
      threadId: launched.run.threadId,
      ...(launched.run.link ? { link: launched.run.link } : {}),
      state: launched.run.state,
      queued: launched.run.state === "queued",
      workspaceStrategy: "worktree",
      ...(launched.run.providerInstanceId ? { providerInstanceId: launched.run.providerInstanceId } : {}),
      ...(launched.run.model ? { model: launched.run.model } : {}),
      ...(launched.run.levelKey ? { level: launched.run.levelKey } : {}),
    });
  }

  return { started, skipped: evaluated.skipped };
}
