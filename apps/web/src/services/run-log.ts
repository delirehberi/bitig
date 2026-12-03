import { RunLogPageSchema, type RunLogPage } from "@bitig/core";
import { request } from "./run-orchestration";

export interface RunLogPageRequest {
  /** The position to read after; omitted for the start of the transcript. */
  readonly afterPosition?: number | undefined;
  readonly signal?: AbortSignal | undefined;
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
