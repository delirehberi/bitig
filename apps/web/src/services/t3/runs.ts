import type {
  AgentRun,
  Comment,
  ReplyToT3RunInput,
  StartT3ThreadInput,
  T3ModelSelection,
  T3ResumeRunResponse,
  T3RunsLiveResponse,
  T3TaskRunLiveResponse,
  Task,
} from "@bitig/core";
import { trackEvent } from "../analytics";
import {
  baseHeaders,
  HTTP_CONFLICT,
  hostQueryFor,
  jsonHeaders,
  parseErrorMessage,
  readWorkspaceBusySession,
  T3ApiError,
  T3WorkspaceBusyApiError,
} from "./shared";

function normalizeRunsLiveResponse(body: Partial<T3RunsLiveResponse> | null): T3RunsLiveResponse {
  if (!body) {
    return { runs: [] };
  }
  return {
    runs: Array.isArray(body.runs) ? body.runs : [],
    ...(Array.isArray(body.activeSessions) ? { activeSessions: body.activeSessions } : {}),
    ...(Array.isArray(body.umbrellaChildren) ? { umbrellaChildren: body.umbrellaChildren } : {}),
    ...(Array.isArray(body.hostErrors) ? { hostErrors: body.hostErrors } : {}),
  };
}

async function throwTaskLaunchError(response: Response, fallback: string): Promise<never> {
  const busySession = response.status === HTTP_CONFLICT ? await readWorkspaceBusySession(response.clone()) : undefined;
  const message = await parseErrorMessage(response, fallback);
  if (busySession) {
    throw new T3WorkspaceBusyApiError(response.status, message, busySession);
  }
  throw new T3ApiError(response.status, message);
}

export async function fetchT3Runs(signal?: AbortSignal): Promise<T3RunsLiveResponse> {
  const response = await fetch("/api/t3/runs", {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 sessions"));
  }
  const body = (await response.json()) as Partial<T3RunsLiveResponse> | null;
  return normalizeRunsLiveResponse(body);
}

export async function fetchTaskT3Run(taskId: string, signal?: AbortSignal): Promise<T3TaskRunLiveResponse> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/t3-run`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 thread status"));
  }
  return (await response.json()) as T3TaskRunLiveResponse;
}

export async function dispatchTaskT3Run(taskId: string): Promise<T3TaskRunLiveResponse> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/t3-run/dispatch`, {
    method: "POST",
    headers: baseHeaders(),
    credentials: "same-origin",
  });
  if (!response.ok) {
    return throwTaskLaunchError(response, "Could not dispatch queued T3 thread");
  }
  return (await response.json()) as T3TaskRunLiveResponse;
}

export async function startTaskT3Run(
  taskId: string,
  input: StartT3ThreadInput = {},
): Promise<{ run: AgentRun; task: Task; code?: string | undefined }> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/t3-run`, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    return throwTaskLaunchError(response, "Could not start T3 thread");
  }
  trackEvent("agent_run_started");
  return (await response.json()) as { run: AgentRun; task: Task; code?: string | undefined };
}

export async function stopTaskT3Run(taskId: string): Promise<T3TaskRunLiveResponse> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/t3-run/stop`, {
    method: "POST",
    headers: baseHeaders(),
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not stop T3 thread"));
  }
  return (await response.json()) as T3TaskRunLiveResponse;
}

/** Settles an untracked orphan sibling thread on its host, so it leaves Active Sessions (#BIT-439). */
export async function settleOrphanT3Session(threadId: string, hostId: string): Promise<void> {
  const response = await fetch(
    `/api/t3/orphan-sessions/${encodeURIComponent(threadId)}/settle${hostQueryFor(hostId)}`,
    {
      method: "POST",
      headers: baseHeaders(),
      credentials: "same-origin",
    },
  );
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not settle T3 session"));
  }
}

export async function respondToTaskT3PendingRequest(
  taskId: string,
  input: { requestId: string; answers: Record<string, string | string[]> },
): Promise<T3TaskRunLiveResponse> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/t3-run/respond`, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not send answer to T3 thread"));
  }
  return (await response.json()) as T3TaskRunLiveResponse;
}

export interface ReplyToTaskT3RunResult {
  readonly comment: Comment;
  readonly switchComment?: Comment | undefined;
  readonly run: AgentRun;
}

/**
 * Saves a reply as a comment and sends it to the task's T3 thread, switching the thread's model first
 * when `modelSelection` differs from it (#BIT-119). A 409 means the thread is mid-turn.
 */
export async function replyToTaskT3Run(taskId: string, input: ReplyToT3RunInput): Promise<ReplyToTaskT3RunResult> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/t3-run/reply`, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not send reply to T3 thread"));
  }
  return (await response.json()) as ReplyToTaskT3RunResult;
}

/** Tries `pickAvailableModel` right away on a paused or retry-waiting run (#BIT-301). */
export async function resumeTaskT3Run(taskId: string): Promise<T3ResumeRunResponse> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/t3-run/resume`, {
    method: "POST",
    headers: baseHeaders(),
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not resume T3 run"));
  }
  return (await response.json()) as T3ResumeRunResponse;
}

/** Continues a paused or stopped run on a confirmed model at the same level or above (#BIT-301). */
export async function continueTaskT3Run(taskId: string, selection: T3ModelSelection): Promise<T3TaskRunLiveResponse> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/t3-run/continue`, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify({ selection }),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not continue T3 run"));
  }
  return (await response.json()) as T3TaskRunLiveResponse;
}
