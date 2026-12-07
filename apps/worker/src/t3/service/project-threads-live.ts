import {
  type ProjectT3Thread,
  type ProjectT3ThreadsResponse,
  type T3ThreadListItem,
  ValidationError,
} from "@bitig/core";
import { type T3McpClient, T3McpError } from "../client";
import { currentTime, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { httpLinkOrUndefined } from "./links";
import { requireThreadProject, toOfflineIfActive } from "./project-thread-scope";
import { omitFalsy } from "../records";
import { connectT3Host } from "./connection";
import { listedThreadState } from "./thread-state";

export interface ListProjectT3ThreadsOptions {
  readonly includeArchived?: boolean | undefined;
}

/** A host that answered, with its listed threads. */
interface ListedHost {
  readonly mcpClient: T3McpClient;
  readonly threadsById: ReadonlyMap<string, T3ThreadListItem>;
}

/** Most threads one host lists when a project's conversations are reconciled. */
const THREAD_LIST_LIMIT = 100;

/** Lists a host's threads, or resolves `undefined` when it is not connected or cannot be read. */
async function listHostThreads(
  deps: T3ServiceDeps,
  hostId: string | undefined,
  now: number,
): Promise<ListedHost | undefined> {
  try {
    const mcpClient = await connectT3Host(deps, requireRecordedHostId(hostId), now);
    const listed = await mcpClient.listThreads({
      allProjects: true,
      includeSubagents: false,
      limit: THREAD_LIST_LIMIT,
    });
    return { mcpClient, threadsById: new Map(listed.map((thread) => [thread.threadId, thread])) };
  } catch (err) {
    if (!(err instanceof T3McpError) && !(err instanceof ValidationError)) throw err;
    return undefined;
  }
}

interface ReportedThread {
  readonly state: ProjectT3Thread["state"];
  readonly link?: string | undefined;
}

/** The state and link the host reports for a stored thread. */
function reportedThread(thread: ProjectT3Thread, host: ListedHost | undefined): ReportedThread {
  if (!host) return { state: toOfflineIfActive(thread), link: thread.link };
  const listed = host.threadsById.get(thread.threadId);
  // Not in the bounded listing (older or deleted on the host): keep what Bitig last saw.
  if (!listed) return thread;
  return { state: listedThreadState(listed), link: httpLinkOrUndefined(listed.link) ?? thread.link };
}

async function reconcileThread(
  deps: T3ServiceDeps,
  thread: ProjectT3Thread,
  host: ListedHost | undefined,
  now: number,
): Promise<ProjectT3Thread> {
  const { projectId = null, threadId, hostId } = thread;
  const { state, link } = reportedThread(thread, host);
  const isUnchanged = state === thread.state && link === thread.link;
  const reconciled = isUnchanged
    ? thread
    : ((await deps.store.updateProjectThreadState(projectId, threadId, {
        hostId,
        state,
        ...omitFalsy({ link }),
        now,
      })) ?? thread);
  if (!host || (reconciled.state !== "failed" && reconciled.state !== "stopped")) return reconciled;
  const stopReason = await host.mcpClient.readThreadStopReason(threadId).catch(() => undefined);
  return stopReason ? { ...reconciled, stopReason } : reconciled;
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

  const now = currentTime(deps);
  const hosts = new Map<string | undefined, ListedHost | undefined>();
  const threads: ProjectT3Thread[] = [];
  for (const thread of stored) {
    if (thread.archivedAt !== undefined) {
      threads.push(thread);
      continue;
    }
    if (!hosts.has(thread.hostId)) hosts.set(thread.hostId, await listHostThreads(deps, thread.hostId, now));
    threads.push(await reconcileThread(deps, thread, hosts.get(thread.hostId), now));
  }
  return { threads };
}
