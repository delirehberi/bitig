import {
  type AgentRunState,
  deriveLiveAgentRunState,
  type ProjectT3Thread,
  type ProjectT3ThreadsResponse,
  type T3ThreadListItem,
  ValidationError,
} from "@bitig/core";
import { type T3McpClient, T3McpError } from "../client";
import { createActiveT3McpClient } from "./connection";
import { requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { httpLinkOrUndefined } from "./links";
import { requireThreadProject, toOfflineIfActive } from "./project-thread-scope";

export interface ListProjectT3ThreadsOptions {
  readonly includeArchived?: boolean | undefined;
}

/**
 * Lists a project's Bitig-started threads (#BIT-127), pinned first then newest first (#BIT-273),
 * reconciling each active thread's state with its originating host's `t3_thread_list` (#BIT-147).
 * Archived threads are omitted by default unless `includeArchived: true` is passed.
 */
export async function listProjectT3ThreadsLive(
  deps: T3ServiceDeps,
  projectId: string | null,
  options?: ListProjectT3ThreadsOptions,
): Promise<ProjectT3ThreadsResponse> {
  await requireThreadProject(deps.storage, projectId);
  const stored = await deps.store.listProjectThreads(
    projectId,
    options?.includeArchived ? { includeArchived: true } : undefined,
  );
  if (stored.length === 0) {
    return { threads: [] };
  }

  const now = deps.now ? deps.now() : Date.now();
  const hostStateByKey = new Map<
    string,
    { mcpClient: T3McpClient | undefined; listedById: Map<string, T3ThreadListItem> | undefined }
  >();

  const getHostState = async (hostId: string | undefined) => {
    const key = hostId ?? "";
    const cached = hostStateByKey.get(key);
    if (cached) return cached;

    let mcpClient: T3McpClient | undefined;
    let listedById: Map<string, T3ThreadListItem> | undefined;
    try {
      mcpClient = await createActiveT3McpClient({
        store: deps.store,
        encryptionKey: deps.encryptionKey,
        hostId: requireRecordedHostId(hostId),
        fetchFn: deps.fetchFn,
        now,
      });
      const listed = await mcpClient.listThreads({ allProjects: true, includeSubagents: false, limit: 100 });
      listedById = new Map(listed.map((t) => [t.threadId, t]));
    } catch (err) {
      if (!(err instanceof T3McpError) && !(err instanceof ValidationError)) {
        throw err;
      }
      mcpClient = undefined;
      listedById = undefined;
    }

    const entry = { mcpClient, listedById };
    hostStateByKey.set(key, entry);
    return entry;
  };

  const threads: ProjectT3Thread[] = [];
  for (const thread of stored) {
    if (thread.archivedAt !== undefined) {
      threads.push(thread);
      continue;
    }

    const targetHostId = thread.hostId;
    const { mcpClient, listedById } = await getHostState(targetHostId);
    const listedThread = listedById?.get(thread.threadId);
    let nextState: AgentRunState;
    let nextLink = thread.link;
    if (!listedById) {
      nextState = toOfflineIfActive(thread);
    } else if (listedThread) {
      nextState = deriveLiveAgentRunState({
        threadStatus: listedThread.status,
        pendingRequestCount: listedThread.pendingRequestCount,
        activeRunId: listedThread.activeRunId,
        settled: listedThread.settled,
        pendingBackgroundTasks: listedThread.pendingBackgroundTasks,
      });
      nextLink = httpLinkOrUndefined(listedThread.link) ?? thread.link;
    } else {
      // Not in the bounded listing (older or deleted on the host): keep what Bitig last saw.
      nextState = thread.state;
    }

    const reconciled =
      nextState === thread.state && nextLink === thread.link
        ? thread
        : ((await deps.store.updateProjectThreadState(projectId, thread.threadId, {
            hostId: targetHostId,
            state: nextState,
            ...(nextLink ? { link: nextLink } : {}),
            now,
          })) ?? thread);

    const stopReason =
      mcpClient && listedById && (reconciled.state === "failed" || reconciled.state === "stopped")
        ? await mcpClient.readThreadStopReason(reconciled.threadId).catch(() => undefined)
        : undefined;

    threads.push(stopReason ? { ...reconciled, stopReason } : reconciled);
  }
  return { threads };
}
