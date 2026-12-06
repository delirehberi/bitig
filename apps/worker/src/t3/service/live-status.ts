import {
  type AgentRun,
  deriveLiveAgentRunState,
  nextLevelUp,
  type RunLevel,
  type T3ContinueModelOption,
  type T3TaskRunLiveResponse,
} from "@bitig/core";
import { isFailoverRun, isFailoverStop, listRunContinueOptions } from "../../failover/continue";
import { ignoreMissingT3Table } from "../provider-availability";
import { type T3McpClient, T3McpError } from "../client";
import { syncPendingRequestNeedsHuman } from "./child-needs-human";
import { createActiveT3McpClient } from "./connection";
import type { T3ServiceDeps } from "./deps";
import { reconcileLimitedRun } from "./failover";
import { persistLiveGitMetadata, persistLiveRunUsage } from "./git-metadata";
import { resolveOriginatingTaskHostId } from "./originating-host";
import { dispatchQueuedTaskT3Run } from "./queued-dispatch";
import { afterRunStateChange, resolveUmbrellaRunState } from "./run-state";

export async function resolveNextLevelUpForTask(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskId: string,
  run: AgentRun | null,
  hostId?: string,
  stopReason?: string,
): Promise<RunLevel | undefined> {
  // Failover owns usage-limit and temporary-error stops, so a stronger level is not offered for them (#BIT-297).
  if (run && (isFailoverRun(run) || isFailoverStop(run, stopReason, deps.now ? deps.now() : Date.now()))) {
    return undefined;
  }
  const task = await deps.storage.getTask(taskId);
  const isFailedOrNeedsHuman = run?.state === "failed" || Boolean(task?.needsHuman);
  if (!isFailedOrNeedsHuman) {
    return undefined;
  }

  const now = deps.now ? deps.now() : Date.now();
  const [profile, projectSettings, levels] = await Promise.all([
    deps.store.getTaskRunProfile(taskId),
    task ? deps.store.getProjectRunSettings(task.projectId) : Promise.resolve(undefined),
    deps.store.listRunLevels({
      ...(hostId ? { hostId } : {}),
      now,
    }),
  ]);

  let currentLevelKey =
    run?.levelKey ??
    profile?.level ??
    projectSettings?.defaultRunLevel;

  if (!currentLevelKey && run?.model) {
    const matchedLevel = levels.find((l) => l.selection?.model.trim() === run.model?.trim());
    if (matchedLevel) {
      currentLevelKey = matchedLevel.key;
    }
  }

  if (!currentLevelKey) {
    return undefined;
  }
  return nextLevelUp(levels, currentLevelKey);
}

async function resolveContinueOptionsForTask(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskId: string,
  run: AgentRun | null,
): Promise<readonly T3ContinueModelOption[] | undefined> {
  if (!run?.hostId) return undefined;
  if (run.state !== "limited" && run.state !== "failed" && run.state !== "stopped") {
    return undefined;
  }
  const task = await deps.storage.getTask(taskId);
  if (!task) return undefined;
  const now = deps.now ? deps.now() : Date.now();
  const options = await ignoreMissingT3Table(
    listRunContinueOptions(deps.store, run, task.projectId, now),
    [],
  );
  return options.length > 0 ? options : undefined;
}

export async function enrichTaskRunLiveResponse(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskId: string,
  base: T3TaskRunLiveResponse,
  hostId?: string,
): Promise<T3TaskRunLiveResponse> {
  const [nextLevel, continueOptions] = await Promise.all([
    resolveNextLevelUpForTask(deps, taskId, base.run, hostId ?? base.run?.hostId, base.stopReason),
    resolveContinueOptionsForTask(deps, taskId, base.run),
  ]);
  return {
    ...base,
    ...(nextLevel ? { nextLevelUp: nextLevel } : {}),
    ...(continueOptions ? { continueOptions } : {}),
  };
}

/**
 * Checks the live T3 thread status when a task is opened.
 * Updates run state and Git metadata in D1, broadcasts `agent_run.updated` if changed, and syncs
 * interactive T3 pending questions into `task.needsHuman` (#BIT-255), while NEVER mutating the
 * Bitig task's status (`in_progress`, `done`, `archived`).
 */
export async function getTaskT3RunLiveStatus(
  deps: T3ServiceDeps,
  taskId: string,
): Promise<T3TaskRunLiveResponse> {
  const withNextLevel = async (
    base: T3TaskRunLiveResponse,
    hostId?: string,
  ): Promise<T3TaskRunLiveResponse> => enrichTaskRunLiveResponse(deps, taskId, base, hostId);

  let existingRun = await deps.store.getAgentRunByTaskId(taskId);
  if (!existingRun) {
    return await withNextLevel({
      run: null,
      pendingQuestions: [],
    });
  }
  if (existingRun.state === "limited") {
    const reconciled = await reconcileLimitedRun(deps, existingRun);
    return await withNextLevel({ run: reconciled, pendingQuestions: [] }, reconciled.hostId);
  }

  const now = deps.now ? deps.now() : Date.now();
  const targetHostId = await resolveOriginatingTaskHostId(deps, taskId, existingRun);
  const hasPendingBefore = await deps.store.requests.hasPending(taskId);
  let mcpClient: T3McpClient;
  try {
    mcpClient = await createActiveT3McpClient({
      store: deps.store,
      encryptionKey: deps.encryptionKey,
      hostId: targetHostId,
      fetchFn: deps.fetchFn,
      now,
    });
  } catch {
    if (hasPendingBefore || existingRun.state === "queued") {
      const queuedRun =
        existingRun.state === "queued"
          ? existingRun
          : ((await deps.store.updateAgentRunState(taskId, { state: "queued", now })) ?? existingRun);
      if (queuedRun.state !== existingRun.state && deps.publishRealtime) {
        await deps.publishRealtime({ type: "agent_run.updated", run: queuedRun }).catch(() => undefined);
      }
      return await withNextLevel(
        {
          run: queuedRun,
          pendingQuestions: [],
        },
        targetHostId,
      );
    }
    const offlineRun =
      existingRun.state === "offline"
        ? existingRun
        : ((await deps.store.updateAgentRunState(taskId, { state: "offline", now })) ?? existingRun);
    if (offlineRun.state !== existingRun.state && deps.publishRealtime) {
      await deps.publishRealtime({ type: "agent_run.updated", run: offlineRun }).catch(() => undefined);
    }
    return await withNextLevel(
      {
        run: offlineRun,
        pendingQuestions: [],
      },
      targetHostId,
    );
  }

  if (hasPendingBefore || existingRun.state === "queued") {
    try {
      const dispatched = await dispatchQueuedTaskT3Run(deps, taskId, mcpClient);
      if (dispatched.run) {
        existingRun = dispatched.run;
      }
    } catch (err) {
      if (!(err instanceof T3McpError)) {
        throw err;
      }
    }
  }

  if ((await deps.store.requests.hasPending(taskId)) || existingRun.threadId.startsWith("queued:")) {
    return await withNextLevel(
      {
        run: (await deps.store.getAgentRunByTaskId(taskId)) ?? existingRun,
        pendingQuestions: [],
      },
      targetHostId,
    );
  }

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

    const stateUpdatedRun =
      nextState === existingRun.state
        ? existingRun
        : ((await deps.store.updateAgentRunState(taskId, { state: nextState, now })) ?? existingRun);

    let updatedRun = await persistLiveRunUsage(
      deps,
      await persistLiveGitMetadata(deps, stateUpdatedRun, live.gitMetadata, now),
      live.runUsage,
      now,
    );
    if (updatedRun !== existingRun && deps.publishRealtime) {
      await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
    }
    const needsHumanSync = await syncPendingRequestNeedsHuman(deps, {
      taskId,
      previousState: existingRun.state,
      nextState: updatedRun.state,
      pendingQuestions: live.pendingQuestions,
      now,
    });
    updatedRun = await afterRunStateChange(deps, existingRun, updatedRun, live.stopReason, {
      forceWorkQueueDispatch: needsHumanSync.changed,
    });

    return await withNextLevel(
      {
        run: updatedRun,
        ...(needsHumanSync.changed && needsHumanSync.task ? { task: needsHumanSync.task } : {}),
        ...(live.pendingRequestId ? { pendingRequestId: live.pendingRequestId } : {}),
        pendingQuestions: live.pendingQuestions,
        ...(live.stopReason ? { stopReason: live.stopReason } : {}),
      },
      targetHostId,
    );
  } catch (err) {
    if (err instanceof T3McpError) {
      if (await deps.store.requests.hasPending(taskId)) {
        return await withNextLevel(
          {
            run: (await deps.store.getAgentRunByTaskId(taskId)) ?? existingRun,
            pendingQuestions: [],
          },
          targetHostId,
        );
      }
      const offlineRun =
        existingRun.state === "offline"
          ? existingRun
          : ((await deps.store.updateAgentRunState(taskId, { state: "offline", now })) ?? existingRun);
      if (offlineRun.state !== existingRun.state && deps.publishRealtime) {
        await deps.publishRealtime({ type: "agent_run.updated", run: offlineRun }).catch(() => undefined);
      }
      return await withNextLevel(
        {
          run: offlineRun,
          pendingQuestions: [],
        },
        targetHostId,
      );
    }
    throw err;
  }
}
