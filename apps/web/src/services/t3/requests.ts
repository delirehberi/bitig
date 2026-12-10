import type { ProjectT3Thread, RespondT3PendingRequestInput } from "@bitig/core";
import { hostQueryFor, jsonHeaders, parseErrorMessage, T3ApiError } from "./shared";

export async function respondToConversationT3Request(
  thread: ProjectT3Thread,
  input: RespondT3PendingRequestInput,
  signal: AbortSignal,
): Promise<ProjectT3Thread> {
  const base =
    thread.projectId === undefined
      ? "/api/t3/threads"
      : `/api/t3/projects/${encodeURIComponent(thread.projectId)}/threads`;
  const response = await fetch(`${base}/${encodeURIComponent(thread.threadId)}/respond${hostQueryFor(thread.hostId)}`, {
    method: "POST",
    headers: jsonHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok) {
    throw new T3ApiError(response.status, await parseErrorMessage(response, "Could not send answer to T3 thread"));
  }
  return (await response.json()) as ProjectT3Thread;
}
