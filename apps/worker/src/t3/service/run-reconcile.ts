import {
  type AgentRun,
  isActiveAgentRunState,
  type T3PendingQuestion,
  type T3ThreadListItem,
  type Task,
} from "@bitig/core";
import type { T3McpClient } from "../client/client";
import { T3McpError } from "../client/errors";
import { omitFalsy, omitUndefined } from "../records";
import { publishRun, type T3ServiceDeps } from "./deps";
import { reconcileLimitedRun } from "./failover";
import { persistLiveGitMetadata } from "./git-metadata";
import { httpLinkOrUndefined, untrackedThreadWebLink } from "./links";
import { type LiveHost, type LiveHosts, recordHostError } from "./live-hosts";
import { isQueuedThreadId } from "./queue-payloads";
import { hasReadThreadEnd, saveRunEndReason } from "./run-end-reason";
import { finishRunSync, readableQuestions } from "./run-sync";
import { listedThreadState, liveThreadState } from "./thread-state";
import { resolveUmbrellaRunState } from "./umbrella-run-state";

export interface RunReconcileContext {
  readonly hosts: LiveHosts;
  /** Updated when a run's pending question changes its task. */
  readonly tasksById: Map<string, Task>;
  readonly now: number;
}

/** The run being reconciled: as first listed, and as stored now. */
interface ReconciledRun {
  readonly snapshot: AgentRun;
  readonly run: AgentRun;
  readonly hostId: string;
  readonly mcpClient: T3McpClient;
}

/** A listed thread carries the live fields a run's state depends on; T3 may omit them (#BIT-218, #BIT-280). */
function listedThreadHasLiveFields(thread: T3ThreadListItem): boolean {
  return (
    thread.activeRunId !== undefined &&
    thread.pendingRequestCount !== undefined &&
    thread.pendingBackgroundTasks !== undefined
  );
}

async function finishReconcile(
  deps: T3ServiceDeps,
  run: AgentRun,
  updated: AgentRun,
  live: RunReconcileContext & Pick<Parameters<typeof finishRunSync>[3], "pendingQuestions" | "stopReason">,
): Promise<AgentRun> {
  const { tasksById, pendingQuestions, stopReason, now } = live;
  const existingTask = tasksById.get(run.taskId);
  const synced = await finishRunSync(deps, run, updated, { pendingQuestions, stopReason, existingTask, now });
  if (synced.task) tasksById.set(run.taskId, synced.task);
  return synced.run;
}

/** The questions a thread waits on, or `undefined` when T3 cannot read them. */
async function readPendingQuestions(
  mcpClient: T3McpClient,
  run: AgentRun,
): Promise<readonly T3PendingQuestion[] | undefined> {
  if (run.state !== "waiting_for_approval") return undefined;
  try {
    return readableQuestions(await mcpClient.readThreadPendingQuestions(run.threadId));
  } catch (err) {
    if (!(err instanceof T3McpError)) throw err;
    return undefined;
  }
}

/**
 * The web link to store for a listed run. A stored link an earlier poll already replaced with
 * `t3-thread://` is repaired from the host's web-link template, so existing runs get their Open
 * thread link back (#BIT-215).
 */
function listedRunLink(
  thread: T3ThreadListItem,
  run: AgentRun,
  template: Parameters<typeof untrackedThreadWebLink>[0],
): string | undefined {
  return (
    httpLinkOrUndefined(thread.link) ??
    httpLinkOrUndefined(run.link) ??
    untrackedThreadWebLink(template, thread.threadId) ??
    run.link
  );
}

/** Stores the state and link a listed thread reports. */
async function saveListedState(
  deps: T3ServiceDeps,
  { run, hostId }: ReconciledRun,
  thread: T3ThreadListItem,
  { hosts, now }: RunReconcileContext,
): Promise<AgentRun> {
  const listedState = listedThreadState(thread);
  // T3 lists a turn that ended on a provider error as completed, so the state read from the thread stays (#BIT-459).
  const isEndKnown = !isActiveAgentRunState(listedState) && hasReadThreadEnd(run, thread.updatedAt);
  const state = isEndKnown ? run.state : await resolveUmbrellaRunState(deps, run, listedState);
  const refreshed = (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run;
  const link = listedRunLink(thread, refreshed, hosts.webLinkTemplates.get(hostId));
  if (state === refreshed.state && link === refreshed.link) return refreshed;
  return (await deps.store.updateAgentRunState(run.taskId, { state, ...omitFalsy({ link }), now })) ?? refreshed;
}

async function reconcileListedRun(
  deps: T3ServiceDeps,
  target: ReconciledRun,
  thread: T3ThreadListItem,
  context: RunReconcileContext,
): Promise<AgentRun> {
  const { snapshot, run, mcpClient } = target;
  const stateUpdatedRun = await saveListedState(deps, target, thread, context);
  const { branch, pullRequestUrls } = thread.gitMetadata ?? {};
  const gitMetadata = omitUndefined({ branch: branch ?? undefined, pullRequestUrls });
  const updatedRun = await persistLiveGitMetadata(deps, stateUpdatedRun, gitMetadata, context.now);
  if (updatedRun.state !== snapshot.state) await publishRun(deps, updatedRun);
  const pendingQuestions = await readPendingQuestions(mcpClient, updatedRun);
  return finishReconcile(deps, run, updatedRun, { ...context, pendingQuestions });
}

async function reconcileReadRun(
  deps: T3ServiceDeps,
  { snapshot, run, hostId, mcpClient }: ReconciledRun,
  context: RunReconcileContext,
  threadUpdatedAt: string | undefined,
): Promise<AgentRun> {
  const { hosts, now } = context;
  try {
    const live = await mcpClient.readThreadLiveStatus(run.threadId);
    const state = await resolveUmbrellaRunState(deps, run, liveThreadState(live));
    const refreshed = (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run;
    const stateUpdatedRun =
      state === refreshed.state
        ? refreshed
        : ((await deps.store.updateAgentRunState(run.taskId, { state, now })) ?? refreshed);
    const gitUpdatedRun = await persistLiveGitMetadata(deps, stateUpdatedRun, live.gitMetadata, now);
    const updatedRun = await saveRunEndReason(deps, gitUpdatedRun, { turnEnd: live.turnEnd, now, threadUpdatedAt });
    if (updatedRun !== snapshot) await publishRun(deps, updatedRun);
    return await finishReconcile(deps, run, updatedRun, {
      ...context,
      pendingQuestions: readableQuestions(live),
      stopReason: live.stopReason,
    });
  } catch (err) {
    if (!(err instanceof T3McpError)) throw err;
    recordHostError(hosts.errors, hostId, err);
    return run;
  }
}

/** Umbrella runs are read again, in case an earlier child's state change in this pass already handed back the batch. */
async function rereadUmbrellaRun(deps: T3ServiceDeps, snapshot: AgentRun): Promise<AgentRun> {
  if (!snapshot.waitingForTaskId) return snapshot;
  return (await deps.store.getAgentRunByTaskId(snapshot.taskId)) ?? snapshot;
}

/**
 * Whether the thread list says enough to update the run. It does not say how a turn ended, so a thread
 * that newly ended is read: its last word may be a provider error (#BIT-459). An umbrella waiting on its
 * children is idle on T3 the whole time, and its children decide its state.
 */
function isListingEnough(run: AgentRun, thread: T3ThreadListItem): boolean {
  if (!listedThreadHasLiveFields(thread)) return false;
  if (run.state === "waiting_subagent") return true;
  const listedState = listedThreadState(thread);
  return isActiveAgentRunState(listedState) || listedState === run.state || hasReadThreadEnd(run, thread.updatedAt);
}

async function reconcileWithHost(
  deps: T3ServiceDeps,
  source: Omit<ReconciledRun, "mcpClient">,
  { mcpClient, threadsById }: LiveHost,
  context: RunReconcileContext,
): Promise<AgentRun> {
  const { run } = source;
  const target = { ...source, mcpClient };
  const thread = threadsById.get(run.threadId);
  // A listed thread is trusted only when the list carries its live fields; otherwise the thread is read (#BIT-218, #BIT-280).
  if (thread && isListingEnough(run, thread)) return reconcileListedRun(deps, target, thread, context);
  return thread || isActiveAgentRunState(run.state) ? reconcileReadRun(deps, target, context, thread?.updatedAt) : run;
}

/** Brings one stored run up to date with its host, or returns it as stored when the host cannot be read. */
export async function reconcileRun(
  deps: T3ServiceDeps,
  snapshot: AgentRun,
  context: RunReconcileContext,
): Promise<AgentRun> {
  const run = await rereadUmbrellaRun(deps, snapshot);
  const wasHandedBack = snapshot.waitingForTaskId && !run.waitingForTaskId && run.state === "working";
  if (wasHandedBack) return run;
  if (run.state === "limited") return reconcileLimitedRun(deps, run);
  if (run.state === "queued" || isQueuedThreadId(run.threadId)) return run;
  const { hostId = "" } = run;
  const host = context.hosts.byId.get(hostId);
  return host ? reconcileWithHost(deps, { snapshot, run, hostId }, host, context) : run;
}
