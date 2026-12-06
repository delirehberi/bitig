import { RunLogPageSchema, type RunLogPage } from "@bitig/core";
import { request } from "./run-orchestration";

export interface RunLogPageRequest {
  /** The position to read after; omitted for the start of the transcript. */
  readonly afterPosition?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface ConversationRunLogPageRequest extends RunLogPageRequest {
  readonly hostId?: string | undefined;
}

/** One page of a task's run transcript, read from T3 on demand (#BIT-286). Nothing is cached server-side. */
export function fetchRunLogPage(taskId: string, options: RunLogPageRequest = {}): Promise<RunLogPage> {
  const query = options.afterPosition !== undefined ? `?after=${String(options.afterPosition)}` : "";
  return request(
    `/api/tasks/${encodeURIComponent(taskId)}/run-log${query}`,
    { signal: options.signal, withActiveOrg: true, fallback: "Could not load the run log" },
    (body: unknown): body is RunLogPage => RunLogPageSchema.safeParse(body).success,
  );
}

/** One page of a conversation's run transcript, read from T3 on demand (#BIT-349). Nothing is cached server-side. */
export function fetchConversationRunLogPage(
  projectId: string | undefined,
  threadId: string,
  options: ConversationRunLogPageRequest = {},
): Promise<RunLogPage> {
  const basePath =
    projectId === undefined
      ? `/api/t3/threads/${encodeURIComponent(threadId)}/run-log`
      : `/api/t3/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}/run-log`;
  const query = new URLSearchParams();
  if (options.afterPosition !== undefined) query.set("after", String(options.afterPosition));
  if (options.hostId) query.set("hostId", options.hostId);
  const url = query.size > 0 ? `${basePath}?${query.toString()}` : basePath;
  return request(
    url,
    { signal: options.signal, withActiveOrg: true, fallback: "Could not load the run log" },
    (body: unknown): body is RunLogPage => RunLogPageSchema.safeParse(body).success,
  );
}
