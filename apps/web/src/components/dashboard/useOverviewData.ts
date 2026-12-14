import type { AgentRun, Project, T3ProjectActiveSession, Task } from "@bitig/core";
import { useEffect, useMemo, useState } from "react";
import { useT3Runs } from "../../hooks/useT3Runs";
import { fetchWorkQueues, type WorkQueueView } from "../../services/work-queue";
import type { WorkStallView } from "../../services/work-stalls";
import { resolveWorkspaceActiveSessions } from "../projects/activeSessions";
import { buildAttentionItems, countNeedsYou, findStalledTasks, workingNowSessions } from "./dashboard-model";

const DASHBOARD_T3_POLL_INTERVAL_MS = 30_000;

export function useOverviewWorkQueues(
  t3Available: boolean,
  suppliedQueues: readonly WorkQueueView[] | undefined,
): readonly WorkQueueView[] {
  const queuesSupplied = suppliedQueues !== undefined;
  const [loadedQueues, setLoadedQueues] = useState<readonly WorkQueueView[]>([]);
  useEffect(() => {
    if (!t3Available || queuesSupplied) return;
    const controller = new AbortController();
    fetchWorkQueues(controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) setLoadedQueues(loaded);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.warn("Could not load the work queues", error);
      });
    return () => {
      controller.abort();
    };
  }, [t3Available, queuesSupplied]);
  return suppliedQueues ?? loadedQueues;
}

export interface OverviewDataInput {
  readonly t3Available: boolean;
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
  readonly agentRuns: readonly AgentRun[] | undefined;
  readonly activeSessions: readonly T3ProjectActiveSession[] | undefined;
  readonly workStalls: readonly WorkStallView[];
  readonly now: Date;
}

export function useOverviewData(props: OverviewDataInput) {
  const { t3Available, projects, tasks, agentRuns, activeSessions, workStalls, now } = props;
  const suppliedRuns = agentRuns !== undefined || activeSessions !== undefined;
  const t3Runs = useT3Runs({ enabled: t3Available && !suppliedRuns, pollIntervalMs: DASHBOARD_T3_POLL_INTERVAL_MS });
  const runs = agentRuns ?? t3Runs.runs;
  const sessionsInput = activeSessions ?? t3Runs.activeSessions;
  const sessions = useMemo(
    () => resolveWorkspaceActiveSessions(projects, tasks, runs, sessionsInput),
    [projects, tasks, runs, sessionsInput],
  );
  const dashboardInput = useMemo(() => ({ projects, tasks, runs, sessions }), [projects, tasks, runs, sessions]);
  const nowTime = now.getTime();
  const attention = useMemo(() => buildAttentionItems(dashboardInput), [dashboardInput]);
  const working = useMemo(() => workingNowSessions(sessions, attention), [sessions, attention]);
  const stalled = useMemo(() => {
    const serverStalledTaskIds = new Set(workStalls.flatMap((stall) => (stall.taskId ? [stall.taskId] : [])));
    return findStalledTasks(dashboardInput, new Date(nowTime)).filter(
      (item) => !serverStalledTaskIds.has(item.task.id),
    );
  }, [dashboardInput, nowTime, workStalls]);
  const needsYouCounts = useMemo(() => {
    const base = countNeedsYou(attention, stalled);
    return { ...base, stalled: base.stalled + workStalls.length };
  }, [attention, stalled, workStalls.length]);
  return {
    runs,
    attention,
    working,
    stalled,
    workStalls,
    needsYouCounts,
    isLoading: !suppliedRuns && t3Runs.isLoading,
    error: suppliedRuns ? null : t3Runs.error,
    hostErrors: suppliedRuns ? [] : t3Runs.hostErrors,
    refreshRuns: t3Runs.refresh,
  };
}
