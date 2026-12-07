import type {
  AgentRunState,
  ParallelSkipReason,
  StartUmbrellaReadyChildrenInput,
  StopUmbrellaChildrenResponse,
  T3WorkspaceStrategy,
  UmbrellaChildrenStatusResponse,
} from "@bitig/core";
import { baseHeaders, jsonHeaders, parseErrorMessage, T3ApiError } from "./shared";

interface StartedReadyChildSummary {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly threadId: string;
  readonly link?: string | undefined;
  readonly state: AgentRunState;
  readonly queued: boolean;
  readonly workspaceStrategy: T3WorkspaceStrategy;
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly level?: string | undefined;
}

interface SkippedReadyChildSummary {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly reason: ParallelSkipReason;
  readonly detail: string;
  readonly blockingTaskId?: string | undefined;
  readonly blockingTaskCode?: string | undefined;
  readonly overlappingPath?: string | undefined;
}

export interface StartUmbrellaReadyChildrenResult {
  readonly started: readonly StartedReadyChildSummary[];
  readonly skipped: readonly SkippedReadyChildSummary[];
}

/** Reads the live child status, skip reasons, and next ready batch for an umbrella task (#BIT-191). */
export async function fetchUmbrellaChildren(
  taskId: string,
  signal?: AbortSignal,
): Promise<UmbrellaChildrenStatusResponse> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/children`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load umbrella children"));
  }
  return (await response.json()) as UmbrellaChildrenStatusResponse;
}

/** Starts the next parallel-safe batch of ready children under an umbrella task (#BIT-191). */
export async function startUmbrellaReadyChildren(
  taskId: string,
  input: StartUmbrellaReadyChildrenInput = {},
  signal?: AbortSignal,
): Promise<StartUmbrellaReadyChildrenResult> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/children/start-ready`, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not start ready children"));
  }
  return (await response.json()) as StartUmbrellaReadyChildrenResult;
}

/** Stops every active child T3 session running under an umbrella task (#BIT-191). */
export async function stopAllUmbrellaChildren(
  taskId: string,
  signal?: AbortSignal,
): Promise<StopUmbrellaChildrenResponse> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/children/stop`, {
    method: "POST",
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not stop running children"));
  }
  return (await response.json()) as StopUmbrellaChildrenResponse;
}
