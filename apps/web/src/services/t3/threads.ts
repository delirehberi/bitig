import type {
  CreateProjectFromConversationInput,
  CreateT3TaskDraftsInput,
  DistillProjectT3ThreadInput,
  IdeaT3ThreadsResponse,
  Project,
  ProjectT3Thread,
  ProjectT3ThreadMessagesResponse,
  ProjectT3ThreadsResponse,
  SendProjectT3MessageInput,
  StartIdeaT3ThreadInput,
  StartProjectT3ThreadInput,
  UpdateProjectT3ThreadInput,
} from "@bitig/core";
import { trackEvent } from "../analytics";
import { baseHeaders, hostQueryFor, jsonHeaders, parseErrorMessage, T3ApiError } from "./shared";

interface ThreadRequestOptions {
  readonly signal?: AbortSignal | undefined;
  readonly hostId?: string | undefined;
}

/** Conversations without a project live under `/api/t3/threads` (#BIT-277). */
function projectThreadsPath(projectId: string | undefined): string {
  return projectId === undefined ? "/api/t3/threads" : `/api/t3/projects/${encodeURIComponent(projectId)}/threads`;
}

/** Lists the conversations without a project, and which projects have conversations at all (#BIT-277). */
export async function fetchIdeaT3Threads(signal?: AbortSignal): Promise<IdeaT3ThreadsResponse> {
  const response = await fetch(`${projectThreadsPath(undefined)}?includeArchived=true`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load conversations"));
  }
  const body = (await response.json()) as Partial<IdeaT3ThreadsResponse> | null;
  return {
    threads: Array.isArray(body?.threads) ? body.threads : [],
    projectIds: Array.isArray(body?.projectIds) ? body.projectIds : [],
  };
}

/** Starts a planning conversation without a project in the organisation's ideas workspace (#BIT-277). */
export async function startIdeaT3Thread(input: StartIdeaT3ThreadInput, signal?: AbortSignal): Promise<ProjectT3Thread> {
  const response = await fetch(projectThreadsPath(undefined), {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not start the conversation"));
  }
  trackEvent("conversation_started");
  return (await response.json()) as ProjectT3Thread;
}

/** Asks the agent of a conversation without a project to draft a project from it (#BIT-277). */
export async function requestProjectDraft(
  threadId: string,
  hostId?: string,
  signal?: AbortSignal,
): Promise<ProjectT3Thread> {
  const url = `${projectThreadsPath(undefined)}/${encodeURIComponent(threadId)}/project-draft${hostQueryFor(hostId)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not ask for a project draft"));
  }
  return (await response.json()) as ProjectT3Thread;
}

export interface ProjectFromConversation {
  readonly project: Project;
  readonly thread: ProjectT3Thread;
}

/** Creates the confirmed project, its first draft tasks, and moves the conversation into it (#BIT-277). */
export async function createProjectFromConversation(
  threadId: string,
  input: CreateProjectFromConversationInput,
  hostId?: string,
  signal?: AbortSignal,
): Promise<ProjectFromConversation> {
  const url = `${projectThreadsPath(undefined)}/${encodeURIComponent(threadId)}/project${hostQueryFor(hostId)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not create the project"));
  }
  return (await response.json()) as ProjectFromConversation;
}

/** Lists the project's Bitig-started T3 threads (#BIT-127, #BIT-273), with optional archived conversations. */
export async function fetchProjectT3Threads(
  projectId: string,
  signal?: AbortSignal,
  options?: { readonly includeArchived?: boolean | undefined },
): Promise<ProjectT3Thread[]> {
  const query = options?.includeArchived ? "?includeArchived=true" : "";
  const response = await fetch(`${projectThreadsPath(projectId)}${query}`, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load project T3 threads"));
  }
  const body = (await response.json()) as Partial<ProjectT3ThreadsResponse> | null;
  return Array.isArray(body?.threads) ? body.threads : [];
}

/** Starts a T3 thread for the project without a task (#BIT-127). */
export async function startProjectT3Thread(
  projectId: string,
  input: StartProjectT3ThreadInput,
  signal?: AbortSignal,
): Promise<ProjectT3Thread> {
  const response = await fetch(projectThreadsPath(projectId), {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not start T3 thread"));
  }
  trackEvent("conversation_started");
  return (await response.json()) as ProjectT3Thread;
}

/** Renames, pins/unpins, or archives/unarchives a project conversation (#BIT-273). */
export async function updateProjectT3Thread(
  projectId: string | undefined,
  threadId: string,
  input: UpdateProjectT3ThreadInput,
  options?: ThreadRequestOptions,
): Promise<ProjectT3Thread> {
  const url = `${projectThreadsPath(projectId)}/${encodeURIComponent(threadId)}${hostQueryFor(options?.hostId)}`;
  const response = await fetch(url, {
    method: "PATCH",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not update conversation"));
  }
  return (await response.json()) as ProjectT3Thread;
}

/** Settles a project thread on its host and removes it from Bitig's open list. */
export async function settleProjectT3Thread(
  projectId: string | undefined,
  threadId: string,
  signal?: AbortSignal,
  hostId?: string,
): Promise<void> {
  const url = `${projectThreadsPath(projectId)}/${encodeURIComponent(threadId)}/settle${hostQueryFor(hostId)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not settle T3 thread"));
  }
}

/**
 * Sends a follow-up to a project-level T3 thread, switching its model first when `modelSelection`
 * differs (#BIT-127). A 409 means the thread is mid-turn.
 */
export async function sendProjectT3Message(
  projectId: string | undefined,
  threadId: string,
  input: SendProjectT3MessageInput,
  options?: ThreadRequestOptions,
): Promise<ProjectT3Thread> {
  const url = `${projectThreadsPath(projectId)}/${encodeURIComponent(threadId)}/messages${hostQueryFor(options?.hostId)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not send message to T3 thread"));
  }
  return (await response.json()) as ProjectT3Thread;
}

/**
 * Asks the agent to distill a project thread into a summary, decision notes and proposed tasks; with
 * `archive`, the thread is archived once the reply arrives (#BIT-276).
 */
export async function distillProjectT3Thread(
  projectId: string | undefined,
  threadId: string,
  input: DistillProjectT3ThreadInput,
  options?: ThreadRequestOptions,
): Promise<ProjectT3Thread> {
  const url = `${projectThreadsPath(projectId)}/${encodeURIComponent(threadId)}/distill${hostQueryFor(options?.hostId)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not distill conversation"));
  }
  return (await response.json()) as ProjectT3Thread;
}

/** Creates the reviewed tasks of a distillation as drafts waiting for approval; safe to repeat (#BIT-395). */
export async function createT3TaskDrafts(
  projectId: string | undefined,
  threadId: string,
  input: CreateT3TaskDraftsInput,
  options?: ThreadRequestOptions,
): Promise<ProjectT3Thread> {
  const url = `${projectThreadsPath(projectId)}/${encodeURIComponent(threadId)}/task-drafts${hostQueryFor(options?.hostId)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not create the drafts"));
  }
  return (await response.json()) as ProjectT3Thread;
}

/**
 * Reads user and assistant messages from a project-level T3 thread (#BIT-131), paged forward with
 * `afterPosition` (exclusive). Also returns the thread's reconciled live state.
 */
export async function fetchProjectT3ThreadMessages(
  projectId: string | undefined,
  threadId: string,
  options: {
    readonly afterPosition?: number | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly hostId?: string | undefined;
  } = {},
): Promise<ProjectT3ThreadMessagesResponse> {
  const basePath = `${projectThreadsPath(projectId)}/${encodeURIComponent(threadId)}/messages`;
  const query = new URLSearchParams();
  if (options.afterPosition !== undefined) query.set("after", String(options.afterPosition));
  if (options.hostId) query.set("hostId", options.hostId);
  const url = query.size > 0 ? `${basePath}?${query.toString()}` : basePath;
  const response = await fetch(url, {
    headers: baseHeaders(),
    credentials: "same-origin",
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not load T3 thread messages"));
  }
  return (await response.json()) as ProjectT3ThreadMessagesResponse;
}
