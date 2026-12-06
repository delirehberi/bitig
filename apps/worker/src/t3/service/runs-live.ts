import {
  type AgentRun,
  type Checkpoint,
  deriveLiveAgentRunState,
  isActiveAgentRunState,
  type StorageProvider,
  T3_ACTIVE_THREAD_STATUSES,
  type T3PendingQuestion,
  type T3ProjectActiveSession,
  type T3RunsLiveHostError,
  type T3RunsLiveResponse,
  type T3ThreadListItem,
} from "@bitig/core";
import { type T3McpClient, T3McpError } from "../client";
import { syncPendingRequestNeedsHuman } from "./child-needs-human";
import { createActiveT3McpClient } from "./connection";
import { compositeThreadKey, type T3ServiceDeps } from "./deps";
import { reconcileLimitedRun } from "./failover";
import { persistLiveGitMetadata } from "./git-metadata";
import { hostWebLinkTemplate, httpLinkOrUndefined, untrackedThreadWebLink } from "./links";
import { drainAllQueuedT3Runs } from "./queued-dispatch";
import { afterRunStateChange, resolveUmbrellaRunState } from "./run-state";

/**
 * Syncs and lists T3 agent runs and active project sessions across all connected hosts in the
 * organisation (#BIT-126, #BIT-147).
 */
export async function listT3RunsLive(deps: T3ServiceDeps): Promise<T3RunsLiveResponse> {
  const now = deps.now ? deps.now() : Date.now();
  await drainAllQueuedT3Runs(deps);

  const [connections, existingRuns, mappings, projectThreads] = await Promise.all([
    deps.store.listConnections(),
    deps.store.listAgentRuns(),
    deps.store.listProjectMappings(),
    deps.store.listProjectThreads(),
  ]);
  if (existingRuns.length === 0 && mappings.length === 0) {
    return { runs: [], activeSessions: [] };
  }

  const projectThreadsByCompositeKey = new Map(
    projectThreads.map((t) => [compositeThreadKey(t.hostId, t.threadId), t]),
  );

  // Map `(hostId, t3ProjectId)` to `projectId` so identical t3ProjectIds on two hosts never collide.
  const projectIdByHostAndT3ProjectId = new Map<string, string>();
  for (const mapping of mappings) {
    const resolvedHostId = mapping.hostId ?? "";
    projectIdByHostAndT3ProjectId.set(`${resolvedHostId}\n${mapping.t3ProjectId}`, mapping.projectId);
  }

  const clientsByHostId = new Map<string, T3McpClient>();
  const threadsByHostId = new Map<string, Map<string, T3ThreadListItem>>();
  // A host's web-link template comes from its first run whose stored link is a usable web link (#BIT-219).
  const webLinkTemplateByHostId = new Map<string, { origin: string; environmentId: string }>();
  for (const run of existingRuns) {
    const hostId = run.hostId;
    if (!hostId || webLinkTemplateByHostId.has(hostId)) continue;
    const template = hostWebLinkTemplate(run.link);
    if (template) webLinkTemplateByHostId.set(hostId, template);
  }
  const listedThreadsWithHost: { hostId: string; thread: T3ThreadListItem }[] = [];
  const hostErrors: T3RunsLiveHostError[] = [];

  for (const connection of connections) {
    let client: T3McpClient;
    try {
      client = await createActiveT3McpClient({
        store: deps.store,
        encryptionKey: deps.encryptionKey,
        hostId: connection.id,
        fetchFn: deps.fetchFn,
        now,
      });
    } catch (err) {
      recordHostError(hostErrors, connection.id, err);
      continue;
    }
    clientsByHostId.set(connection.id, client);
    try {
      const hostThreads = await client.listThreads({
        allProjects: true,
        includeSubagents: false,
        limit: LIVE_ACTIVE_THREAD_LIMIT,
        statuses: T3_ACTIVE_THREAD_STATUSES,
      });
      threadsByHostId.set(connection.id, new Map(hostThreads.map((t) => [t.threadId, t])));
      for (const thread of hostThreads) {
        listedThreadsWithHost.push({ hostId: connection.id, thread });
      }
    } catch (err) {
      clientsByHostId.delete(connection.id);
      recordHostError(hostErrors, connection.id, err);
    }
  }

  const tasks = await deps.storage.getTasks();
  const tasksById = new Map(tasks.map((t) => [t.id, t]));
  const resolveRunHostId = (run: AgentRun): string | undefined => {
    return run.hostId;
  };

  const reconciledById = new Map<string, AgentRun>();
  const runs: AgentRun[] = [];
  const pushRun = (run: AgentRun, existingRun: AgentRun): void => {
    reconciledById.set(existingRun.id, run);
  };

  // Active runs go first (freeing finished host slots), then due `limited` runs (reclaiming slots),
  // then umbrella runs waiting on child tasks so they see their children's reconciled state (#BIT-141, #BIT-189, #BIT-300).
  const reconcileOrder = [
    ...existingRuns.filter((run) => !run.waitingForTaskId && run.state !== "limited"),
    ...existingRuns.filter((run) => !run.waitingForTaskId && run.state === "limited"),
    ...existingRuns.filter((run) => run.waitingForTaskId),
  ];
  for (const snapshotRun of reconcileOrder) {
    // Re-read umbrella runs in case an earlier child's state change in this pass already handed back the batch.
    const existingRun = snapshotRun.waitingForTaskId
      ? ((await deps.store.getAgentRunByTaskId(snapshotRun.taskId)) ?? snapshotRun)
      : snapshotRun;
    if (snapshotRun.waitingForTaskId && !existingRun.waitingForTaskId && existingRun.state === "working") {
      pushRun(existingRun, snapshotRun);
      continue;
    }
    if (existingRun.state === "limited") {
      pushRun(await reconcileLimitedRun(deps, existingRun), snapshotRun);
      continue;
    }

    const runHostId = resolveRunHostId(existingRun);
    const mcpClient = runHostId ? clientsByHostId.get(runHostId) : undefined;
    const hostThreadsById = runHostId ? threadsByHostId.get(runHostId) : undefined;
    if (!runHostId || !mcpClient || !hostThreadsById || existingRun.state === "queued" || existingRun.threadId.startsWith("queued:")) {
      pushRun(existingRun, snapshotRun);
      continue;
    }

    const listedThread = hostThreadsById.get(existingRun.threadId);
    // A listed thread is trusted only when the list carries its live fields; otherwise the thread is read (#BIT-218, #BIT-280).
    if (listedThread && listedThreadHasLiveFields(listedThread)) {
      const nextState = await resolveUmbrellaRunState(
        deps,
        existingRun,
        deriveLiveAgentRunState({
          threadStatus: listedThread.status,
          pendingRequestCount: listedThread.pendingRequestCount,
          activeRunId: listedThread.activeRunId,
          settled: listedThread.settled,
          pendingBackgroundTasks: listedThread.pendingBackgroundTasks,
        }),
      );
      const refreshedAfterUmbrella = (await deps.store.getAgentRunByTaskId(existingRun.taskId)) ?? existingRun;
      // A stored link an earlier poll already replaced with `t3-thread://` is repaired from the host's
      // web-link template, so existing runs get their Open thread link back (#BIT-215).
      const nextLink =
        httpLinkOrUndefined(listedThread.link) ??
        httpLinkOrUndefined(refreshedAfterUmbrella.link) ??
        (runHostId ? untrackedThreadWebLink(webLinkTemplateByHostId.get(runHostId), existingRun.threadId) : undefined) ??
        refreshedAfterUmbrella.link;
      const stateUpdatedRun =
        nextState === refreshedAfterUmbrella.state && nextLink === refreshedAfterUmbrella.link
          ? refreshedAfterUmbrella
          : ((await deps.store.updateAgentRunState(existingRun.taskId, {
              state: nextState,
              ...(nextLink ? { link: nextLink } : {}),
              now,
            })) ?? refreshedAfterUmbrella);
      const listedGitMetadata = listedThread.gitMetadata
        ? {
            ...(typeof listedThread.gitMetadata.branch === "string"
              ? { branch: listedThread.gitMetadata.branch }
              : {}),
            ...(listedThread.gitMetadata.pullRequestUrls !== undefined
              ? { pullRequestUrls: listedThread.gitMetadata.pullRequestUrls }
              : {}),
          }
        : undefined;
      let updatedRun = await persistLiveGitMetadata(deps, stateUpdatedRun, listedGitMetadata, now);
      if (updatedRun.state !== snapshotRun.state && deps.publishRealtime) {
        await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
      }
      let pendingQuestions: readonly T3PendingQuestion[] | undefined;
      if (updatedRun.state === "waiting_for_approval") {
        try {
          const pending = await mcpClient.readThreadPendingQuestions(existingRun.threadId);
          pendingQuestions = pending.pendingQuestions;
        } catch (err) {
          if (!(err instanceof T3McpError)) {
            throw err;
          }
        }
      }
      const needsHumanSync = await syncPendingRequestNeedsHuman(deps, {
        taskId: existingRun.taskId,
        previousState: existingRun.state,
        nextState: updatedRun.state,
        pendingQuestions,
        existingTask: tasksById.get(existingRun.taskId),
        now,
      });
      if (needsHumanSync.task) {
        tasksById.set(existingRun.taskId, needsHumanSync.task);
      }
      updatedRun = await afterRunStateChange(deps, existingRun, updatedRun, undefined, {
        forceWorkQueueDispatch: needsHumanSync.changed,
      });
      pushRun(updatedRun, snapshotRun);
    } else if (listedThread || isActiveAgentRunState(existingRun.state)) {
      try {
        const live = await mcpClient.readThreadLiveStatus(existingRun.threadId);
        const nextState = await resolveUmbrellaRunState(
          deps,
          existingRun,
          deriveLiveAgentRunState({
            thread: live.thread,
            recentRuns: live.recentRuns,
            pendingRequestIds: live.pendingRequestIds,
          }),
        );
        const refreshedAfterUmbrella = (await deps.store.getAgentRunByTaskId(existingRun.taskId)) ?? existingRun;
        const stateUpdatedRun =
          nextState === refreshedAfterUmbrella.state
            ? refreshedAfterUmbrella
            : ((await deps.store.updateAgentRunState(existingRun.taskId, { state: nextState, now })) ?? refreshedAfterUmbrella);
        let updatedRun = await persistLiveGitMetadata(deps, stateUpdatedRun, live.gitMetadata, now);
        if (updatedRun !== snapshotRun && deps.publishRealtime) {
          await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
        }
        const needsHumanSync = await syncPendingRequestNeedsHuman(deps, {
          taskId: existingRun.taskId,
          previousState: existingRun.state,
          nextState: updatedRun.state,
          pendingQuestions: live.pendingQuestions,
          existingTask: tasksById.get(existingRun.taskId),
          now,
        });
        if (needsHumanSync.task) {
          tasksById.set(existingRun.taskId, needsHumanSync.task);
        }
        updatedRun = await afterRunStateChange(deps, existingRun, updatedRun, live.stopReason, {
          forceWorkQueueDispatch: needsHumanSync.changed,
        });
        pushRun(updatedRun, snapshotRun);
      } catch (err) {
        if (!(err instanceof T3McpError)) {
          throw err;
        }
        recordHostError(hostErrors, runHostId, err);
        pushRun(existingRun, snapshotRun);
      }
    } else {
      pushRun(existingRun, snapshotRun);
    }
  }
  for (const existingRun of existingRuns) {
    runs.push(reconciledById.get(existingRun.id) ?? existingRun);
  }

  const failedHostIds = new Set(hostErrors.map((hostError) => hostError.hostId));
  const activeSessions: T3ProjectActiveSession[] = [];
  const seenHostThreadKeys = new Set<string>();

  for (const run of runs) {
    if (!isActiveAgentRunState(run.state)) {
      continue;
    }
    const runHostId = resolveRunHostId(run);
    const task = tasksById.get(run.taskId);
    const projectId =
      task?.projectId ??
      projectIdByHostAndT3ProjectId.get(`${runHostId ?? ""}\n${run.t3ProjectId}`) ??
      projectIdByHostAndT3ProjectId.get(`\n${run.t3ProjectId}`);
    if (!projectId) {
      continue;
    }
    const listedThread = runHostId ? threadsByHostId.get(runHostId)?.get(run.threadId) : undefined;
    seenHostThreadKeys.add(compositeThreadKey(runHostId, run.threadId));
    activeSessions.push({
      threadId: run.threadId,
      projectId,
      ...(runHostId ? { hostId: runHostId } : {}),
      t3ProjectId: run.t3ProjectId,
      state: run.state,
      taskId: run.taskId,
      ...(task?.title ? { title: task.title } : listedThread?.title ? { title: listedThread.title } : {}),
      ...(run.link ? { link: run.link } : {}),
      ...(run.model ? { model: run.model } : listedThread?.model ? { model: listedThread.model } : {}),
      updatedAt: listedThread?.updatedAt ?? run.updatedAt,
      ...(run.state === "waiting_subagent" && run.waitingForTaskId ? { waitingForTaskId: run.waitingForTaskId } : {}),
      ...(runHostId && failedHostIds.has(runHostId) ? { stale: true } : {}),
    });
  }

  for (const { hostId, thread } of listedThreadsWithHost) {
    const compositeKey = compositeThreadKey(hostId, thread.threadId);
    if (seenHostThreadKeys.has(compositeKey)) {
      continue;
    }
    // Project-level threads Bitig started (#BIT-127) keep their stored projectId, title, and model
    // even if T3 omits `projectId` or if the project mapping was later reattached (#BIT-147).
    const projectThread = projectThreadsByCompositeKey.get(compositeKey);
    const t3ProjectId = thread.projectId ?? projectThread?.t3ProjectId;
    if (!t3ProjectId) {
      continue;
    }
    const projectId =
      projectThread?.projectId ??
      projectIdByHostAndT3ProjectId.get(`${hostId}\n${t3ProjectId}`);
    if (!projectId) {
      continue;
    }
    const state = deriveLiveAgentRunState({
      threadStatus: thread.status,
      pendingRequestCount: thread.pendingRequestCount,
      activeRunId: thread.activeRunId,
      settled: thread.settled,
      pendingBackgroundTasks: thread.pendingBackgroundTasks,
    });
    if (!isActiveAgentRunState(state)) {
      continue;
    }
    seenHostThreadKeys.add(compositeKey);
    const title = thread.title ?? projectThread?.title;
    const model = thread.model ?? projectThread?.model;
    // Untracked threads have no stored link, so the web link is derived from a launch link on the same host (#BIT-219).
    const link =
      httpLinkOrUndefined(thread.link) ??
      untrackedThreadWebLink(webLinkTemplateByHostId.get(hostId), thread.threadId);
    activeSessions.push({
      threadId: thread.threadId,
      projectId,
      hostId,
      t3ProjectId,
      state,
      ...(title ? { title } : {}),
      ...(link ? { link } : {}),
      ...(model ? { model: model } : {}),
      ...(thread.updatedAt ? { updatedAt: thread.updatedAt } : {}),
    });
  }

  const umbrellaChildren = await deps.store.listAllAgentRunChildren();

  return {
    runs,
    activeSessions,
    umbrellaChildren,
    hostErrors,
  };
}

/**
 * Most active threads one host lists per poll. 100 is the largest `limit` that T3's `t3_thread_list`
 * accepts; larger values fail its input validation. The status filter keeps the page to active
 * threads (#BIT-215, #BIT-218).
 */
const LIVE_ACTIVE_THREAD_LIMIT = 100;
/** Shown when a host failure carries no message of its own (#BIT-218). */
const UNKNOWN_HOST_ERROR_MESSAGE = "T3 host could not be read";

/** A listed thread carries the live fields a run's state depends on; T3 may omit them (#BIT-218, #BIT-280). */
function listedThreadHasLiveFields(thread: T3ThreadListItem): boolean {
  return (
    thread.activeRunId !== undefined &&
    thread.pendingRequestCount !== undefined &&
    thread.pendingBackgroundTasks !== undefined
  );
}

/** Records one failed read of a host, once per host per poll (#BIT-218). */
function recordHostError(hostErrors: T3RunsLiveHostError[], hostId: string, err: unknown): void {
  if (hostErrors.some((hostError) => hostError.hostId === hostId)) return;
  const message = err instanceof Error && err.message.trim().length > 0 ? err.message : UNKNOWN_HOST_ERROR_MESSAGE;
  hostErrors.push({ hostId, message });
}

/** The child's latest checkpoint: checkpoints are ordered by step index, so the last is the latest step. */
export async function latestCheckpoint(storage: StorageProvider, taskId: string): Promise<Checkpoint | undefined> {
  return (await storage.getCheckpoints(taskId)).at(-1);
}
