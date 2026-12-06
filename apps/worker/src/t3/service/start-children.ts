import {
  type AgentRunState,
  type ParallelSkipReason,
  type Project,
  type T3WorkspaceStrategy,
  taskCode,
} from "@bitig/core";
import { WorkQueueCapReachedError, WorkQueueHeldError } from "../../work-queue/dispatcher";
import { ProvidersUnavailableError } from "../provider-availability";
import { makeValidationIssue, type T3ServiceDeps } from "./deps";
import { launchTaskInT3 } from "./launch";
import { evaluateUmbrellaChildren } from "./umbrella-children";
import type { LaunchTaskInT3Result } from "./launch-target";
import { omitFalsy } from "../records";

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

/** The skip entry of a child whose launch was held, or `undefined` when the launch failed for another reason. */
async function describeHeldChild(
  deps: T3ServiceDeps,
  taskId: string,
  error: unknown,
): Promise<SkippedReadyChildSummary | undefined> {
  const providersUnavailable = error instanceof ProvidersUnavailableError;
  if (!providersUnavailable && !(error instanceof WorkQueueHeldError)) return undefined;
  const task = await deps.storage.getTask(taskId);
  return {
    taskId,
    title: task?.title ?? taskId,
    reason: error instanceof WorkQueueCapReachedError ? "cap_reached" : "blocked",
    detail: providersUnavailable ? error.detail : error.message,
    ...(providersUnavailable
      ? { providersUnavailable, ...omitFalsy({ providersUnavailableUntil: error.until }) }
      : {}),
  };
}

function describeStartedChild({ task, run }: LaunchTaskInT3Result, project: Project | undefined): StartedReadyChildSummary {
  return {
    taskId: task.id,
    title: task.title,
    threadId: run.threadId,
    state: run.state,
    queued: run.state === "queued",
    workspaceStrategy: "worktree",
    ...omitFalsy({
      code: taskCode(task, project),
      link: run.link,
      providerInstanceId: run.providerInstanceId,
      model: run.model,
      level: run.levelKey,
    }),
  };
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
    try {
      const launched = await launchTaskInT3(deps, {
        taskRef: picked.id,
        parentTaskRef: evaluated.parentTask.id,
        workspaceStrategy: "worktree",
        actor: input.actor,
      });
      started.push(describeStartedChild(launched, evaluated.projectById.get(launched.task.projectId)));
    } catch (error) {
      const held = await describeHeldChild(deps, picked.id, error);
      if (!held) throw error;
      evaluated.skipped.push(held);
    }
  }

  return { started, skipped: evaluated.skipped };
}
