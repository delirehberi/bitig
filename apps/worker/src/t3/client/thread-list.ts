import type { T3ThreadListItem } from "@bitig/core";
import { firstTextField, isRecord, omitUndefined, parseItems, runIdOrUndefined } from "../records";
import { parseThreadGitMetadata } from "./git-metadata";
import type { T3CallTool } from "./session";
import { parsePendingBackgroundTasks } from "./thread-summary";

export interface ListT3ThreadsInput {
  readonly allProjects?: boolean | undefined;
  readonly projectId?: string | undefined;
  readonly includeSubagents?: boolean | undefined;
  readonly limit?: number | undefined;
  /** Only threads in these statuses (#BIT-218); omit to list every thread, newest first. */
  readonly statuses?: readonly string[] | undefined;
}

const DEFAULT_THREAD_LIST_LIMIT = 100;

function parseThreadListItem(item: unknown): T3ThreadListItem | undefined {
  if (!isRecord(item)) return undefined;
  const threadId = firstTextField(item, "threadId", "id");
  if (!threadId) return undefined;
  const { pendingRequestCount, settled } = item;
  return {
    threadId,
    ...omitUndefined({
      projectId: firstTextField(item, "projectId"),
      title: firstTextField(item, "title"),
      link: firstTextField(item, "link"),
      status: firstTextField(item, "status"),
      pendingRequestCount: typeof pendingRequestCount === "number" ? pendingRequestCount : undefined,
      activeRunId: runIdOrUndefined(item.activeRunId),
      pendingBackgroundTasks: parsePendingBackgroundTasks(item.pendingBackgroundTasks),
      latestRunId: runIdOrUndefined(item.latestRunId),
      settled: typeof settled === "boolean" ? settled : undefined,
      model: firstTextField(item, "model"),
      providerInstanceId: firstTextField(item, "providerInstanceId"),
      updatedAt: firstTextField(item, "updatedAt"),
    }),
    gitMetadata: parseThreadGitMetadata(item),
  };
}

export async function listThreads(callTool: T3CallTool, input: ListT3ThreadsInput = {}): Promise<T3ThreadListItem[]> {
  const { allProjects = true, includeSubagents = false, limit = DEFAULT_THREAD_LIST_LIMIT, statuses = [] } = input;
  const payload = await callTool("t3_thread_list", {
    allProjects,
    includeSubagents,
    limit,
    ...(input.projectId ? { projectId: input.projectId } : {}),
    ...(statuses.length > 0 ? { statuses: [...statuses] } : {}),
  });
  return parseItems(payload.threads, parseThreadListItem);
}
