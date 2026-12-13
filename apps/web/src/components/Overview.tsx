import type { AgentRun, Project, ProjectT3Thread, StorageMode, T3ProjectActiveSession, Task } from "@bitig/core";
import { useEffect, useMemo, useState } from "react";
import { useDashboardRunActions } from "../hooks/useDashboardRunActions";
import { useT3Runs } from "../hooks/useT3Runs";
import { fetchWorkQueues, type WorkQueueView } from "../services/work-queue";
import { DashboardConversations } from "./dashboard/DashboardConversations";
import { BacklogApprovals } from "./dashboard/BacklogApprovals";
import { buildAttentionItems, countNeedsYou, findStalledTasks, workingNowSessions } from "./dashboard/dashboard-model";
import { NeedsYou } from "./dashboard/NeedsYou";
import { NoProjectsSection, OverviewHeader } from "./dashboard/OverviewHeader";
import { QueueSummary } from "./dashboard/QueueSummary";
import { StatusChips } from "./dashboard/StatusChips";
import { useT3Connected } from "./dashboard/useT3Connected";
import { WorkingNow } from "./dashboard/WorkingNow";
import { resolveWorkspaceActiveSessions } from "./projects/activeSessions";
import { WhereYouLeftOff } from "./WhereYouLeftOff";

interface OverviewProps {
  readonly mode: StorageMode;
  /** Projects shown on the dashboard (not archived). */
  readonly projects?: readonly Project[] | undefined;
  readonly tasks?: readonly Task[] | undefined;
  readonly onArchiveTask?: ((task: Task) => void) | undefined;
  /** Approves a Backlog task from the Awaiting approval group (the task view's Approve action). */
  readonly onApproveTask?: ((task: Task) => void) | undefined;
  /** Overrides the T3 launch from the Stalled group; defaults to the Worker API in `cloudflare` mode. */
  readonly onStartT3Thread?: ((task: Task) => Promise<void>) | undefined;
  /** Overrides dispatching a queued run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onDispatchQueuedRun?: ((taskId: string) => Promise<void>) | undefined;
  /** Overrides cancelling a queued run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onCancelQueuedRun?: ((taskId: string) => Promise<void>) | undefined;
  /** Overrides stopping a possibly stuck run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onStopRun?: ((taskId: string) => Promise<void>) | undefined;
  /** T3 runs and sessions supplied by the caller (tests); the dashboard loads them itself otherwise. */
  readonly agentRuns?: readonly AgentRun[] | undefined;
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  /** Conversations supplied by the caller (tests); DashboardConversations loads them otherwise (#BIT-274). */
  readonly conversations?: readonly ProjectT3Thread[] | undefined;
  /** Work queues supplied by the caller (tests); the dashboard loads them itself otherwise. */
  readonly queues?: readonly WorkQueueView[] | undefined;
  /** The current time; tests pass a fixed one. */
  readonly now?: Date | undefined;
  /** T3 connection state supplied by the caller (tests); the dashboard and its conversations card check it themselves otherwise. */
  readonly t3Connected?: boolean | undefined;
  /** Summary cursor supplied by a test; production reads and updates it through `/api/me`. */
  readonly lastDismissedAt?: string | null | undefined;
  readonly onDismissSummary?: (() => Promise<string>) | undefined;
}

const DASHBOARD_T3_POLL_INTERVAL_MS = 30_000;

function useOverviewWorkQueues(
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

function useOverviewData(props: {
  readonly t3Available: boolean;
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
  readonly agentRuns: readonly AgentRun[] | undefined;
  readonly activeSessions: readonly T3ProjectActiveSession[] | undefined;
  readonly now: Date;
}) {
  const { t3Available, projects, tasks, agentRuns, activeSessions, now } = props;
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
  const stalled = useMemo(() => findStalledTasks(dashboardInput, new Date(nowTime)), [dashboardInput, nowTime]);
  const needsYouCounts = useMemo(() => countNeedsYou(attention, stalled), [attention, stalled]);
  return {
    runs,
    attention,
    working,
    stalled,
    needsYouCounts,
    isLoading: !suppliedRuns && t3Runs.isLoading,
    error: suppliedRuns ? null : t3Runs.error,
    hostErrors: suppliedRuns ? [] : t3Runs.hostErrors,
    refreshRuns: t3Runs.refresh,
  };
}

function OverviewCloudflareColumn({
  projects,
  tasks,
  now,
  t3Connected,
  conversations,
  workQueues,
  data,
  actions,
}: {
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
  readonly now: Date;
  readonly t3Connected: boolean | undefined;
  readonly conversations: OverviewProps["conversations"];
  readonly workQueues: ReturnType<typeof useOverviewWorkQueues>;
  readonly data: ReturnType<typeof useOverviewData>;
  readonly actions: ReturnType<typeof useDashboardRunActions>;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <WorkingNow
        sessions={data.working}
        projects={projects}
        tasks={tasks}
        now={now}
        isLoading={data.isLoading}
        error={data.error}
        hostErrors={data.hostErrors}
        onRetry={() => {
          void data.refreshRuns();
        }}
        onDispatchQueuedRun={actions.dispatchQueuedRun}
        onCancelQueuedRun={actions.cancelQueuedRun}
        onStopRun={actions.stopRun}
      />
      <QueueSummary queues={workQueues} />
      <DashboardConversations enabled projects={projects} t3Connected={t3Connected} threads={conversations} now={now} />
    </div>
  );
}

interface OverviewProjectsBodyProps {
  readonly props: OverviewProps;
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
  readonly now: Date;
  readonly t3Available: boolean;
  readonly workQueues: ReturnType<typeof useOverviewWorkQueues>;
  readonly data: ReturnType<typeof useOverviewData>;
  readonly actions: ReturnType<typeof useDashboardRunActions>;
  readonly lastDismissedAt: string | null | undefined;
  readonly onDismissSummary: (() => Promise<string>) | undefined;
}

function summaryTaskIds(data: ReturnType<typeof useOverviewData>) {
  return {
    backlogApprovals: data.attention.filter((item) => item.reason === "awaiting_approval"),
    waitingTaskIds: data.attention
      .filter((item) => item.reason !== "awaiting_approval" && item.task !== undefined)
      .map((item) => item.key),
    stuckTaskIds: [
      ...data.stalled.map((item) => item.task.id),
      ...data.attention
        .filter((item) => item.reason === "silent_run" || item.reason === "agent_stopped")
        .map((item) => item.key),
    ],
  };
}

function DashboardAttentionSections({
  props,
  data,
  actions,
  now,
  backlogApprovals,
}: {
  readonly props: OverviewProjectsBodyProps["props"];
  readonly data: OverviewProjectsBodyProps["data"];
  readonly actions: OverviewProjectsBodyProps["actions"];
  readonly now: Date;
  readonly backlogApprovals: ReturnType<typeof summaryTaskIds>["backlogApprovals"];
}) {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <NeedsYou
        items={data.attention}
        stalled={data.stalled}
        now={now}
        onArchiveTask={props.onArchiveTask}
        onRestartRun={actions.restartRun}
        onStartT3Thread={actions.startT3Thread}
      />
      <BacklogApprovals items={backlogApprovals} now={now} onApproveTask={props.onApproveTask} />
    </div>
  );
}

function OverviewProjectsBody({
  props,
  projects,
  tasks,
  now,
  t3Available,
  workQueues,
  data,
  actions,
  lastDismissedAt,
  onDismissSummary,
}: OverviewProjectsBodyProps) {
  const { backlogApprovals, waitingTaskIds, stuckTaskIds } = summaryTaskIds(data);
  return (
    <>
      <WhereYouLeftOff
        enabled={t3Available}
        projects={projects}
        tasks={tasks}
        runs={data.runs}
        waitingTaskIds={waitingTaskIds}
        stuckTaskIds={stuckTaskIds}
        lastDismissedAt={lastDismissedAt}
        onDismiss={onDismissSummary}
      />
      <StatusChips needsYou={data.needsYouCounts} working={data.working.length} queues={workQueues} />
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:items-start">
        <DashboardAttentionSections
          props={props}
          data={data}
          actions={actions}
          now={now}
          backlogApprovals={backlogApprovals}
        />
        {t3Available && (
          <OverviewCloudflareColumn
            projects={projects}
            tasks={tasks}
            now={now}
            t3Connected={props.t3Connected}
            conversations={props.conversations}
            workQueues={workQueues}
            data={data}
            actions={actions}
          />
        )}
      </div>
    </>
  );
}

export function Overview(props: OverviewProps) {
  const { mode, projects = [], tasks = [], queues, now = new Date(), t3Connected } = props;
  const t3Available = mode === "cloudflare";
  const connection = useT3Connected(t3Available, t3Connected);
  const workQueues = useOverviewWorkQueues(t3Available, queues);
  const data = useOverviewData({
    t3Available,
    projects,
    tasks,
    agentRuns: props.agentRuns,
    activeSessions: props.activeSessions,
    now,
  });
  const actions = useDashboardRunActions({
    mode,
    onStartT3Thread: props.onStartT3Thread,
    onDispatchQueuedRun: props.onDispatchQueuedRun,
    onCancelQueuedRun: props.onCancelQueuedRun,
    onStopRun: props.onStopRun,
  });

  return (
    <div className="flex flex-col gap-8">
      <OverviewHeader
        t3Available={t3Available}
        disconnected={connection === "disconnected"}
        hasProjects={projects.length > 0}
      />
      {projects.length === 0 ? (
        <NoProjectsSection />
      ) : (
        <OverviewProjectsBody
          props={props}
          projects={projects}
          tasks={tasks}
          now={now}
          t3Available={t3Available}
          workQueues={workQueues}
          data={data}
          actions={actions}
          lastDismissedAt={props.lastDismissedAt}
          onDismissSummary={props.onDismissSummary}
        />
      )}
    </div>
  );
}
