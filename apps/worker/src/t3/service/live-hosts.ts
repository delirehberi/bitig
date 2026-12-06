import {
  type AgentRun,
  T3_ACTIVE_THREAD_STATUSES,
  type T3RunsLiveHostError,
  type T3ThreadListItem,
} from "@bitig/core";
import type { T3McpClient } from "../client/client";
import { connectT3Host } from "./connection";
import type { T3ServiceDeps } from "./deps";
import { hostWebLinkTemplate } from "./links";

/**
 * Most active threads one host lists per poll. 100 is the largest `limit` that T3's `t3_thread_list`
 * accepts; larger values fail its input validation. The status filter keeps the page to active
 * threads (#BIT-215, #BIT-218).
 */
const LIVE_ACTIVE_THREAD_LIMIT = 100;
/** Shown when a host failure carries no message of its own (#BIT-218). */
const UNKNOWN_HOST_ERROR_MESSAGE = "T3 host could not be read";

/** A connected host that answered, with its active threads. */
export interface LiveHost {
  readonly mcpClient: T3McpClient;
  readonly threadsById: ReadonlyMap<string, T3ThreadListItem>;
}

export interface LiveHosts {
  readonly byId: ReadonlyMap<string, LiveHost>;
  readonly errors: T3RunsLiveHostError[];
  /** Web-link template per host, from its first run whose stored link is a usable web link (#BIT-219). */
  readonly webLinkTemplates: ReadonlyMap<string, { origin: string; environmentId: string }>;
}

/** Records one failed read of a host, once per host per poll (#BIT-218). */
export function recordHostError(hostErrors: T3RunsLiveHostError[], hostId: string, err: unknown): void {
  if (hostErrors.some((hostError) => hostError.hostId === hostId)) return;
  const message = err instanceof Error && err.message.trim().length > 0 ? err.message : UNKNOWN_HOST_ERROR_MESSAGE;
  hostErrors.push({ hostId, message });
}

function collectWebLinkTemplates(runs: readonly AgentRun[]): LiveHosts["webLinkTemplates"] {
  const templates = new Map<string, { origin: string; environmentId: string }>();
  for (const { hostId, link } of runs) {
    if (!hostId || templates.has(hostId)) continue;
    const template = hostWebLinkTemplate(link);
    if (template) templates.set(hostId, template);
  }
  return templates;
}

/** Lists the active threads of every connected host. A host that cannot be read ends up in `errors`. */
export async function readLiveHosts(
  deps: T3ServiceDeps,
  connections: readonly { readonly id: string }[],
  runs: readonly AgentRun[],
  now: number,
): Promise<LiveHosts> {
  const byId = new Map<string, LiveHost>();
  const errors: T3RunsLiveHostError[] = [];
  for (const { id } of connections) {
    try {
      const mcpClient = await connectT3Host(deps, id, now);
      const threads = await mcpClient.listThreads({
        allProjects: true,
        includeSubagents: false,
        limit: LIVE_ACTIVE_THREAD_LIMIT,
        statuses: T3_ACTIVE_THREAD_STATUSES,
      });
      byId.set(id, { mcpClient, threadsById: new Map(threads.map((thread) => [thread.threadId, thread])) });
    } catch (err) {
      recordHostError(errors, id, err);
    }
  }
  return { byId, errors, webLinkTemplates: collectWebLinkTemplates(runs) };
}
