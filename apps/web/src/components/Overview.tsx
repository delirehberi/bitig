import type {
  AgentRun,
  Project,
  ProjectT3Thread,
  StorageMode,
  T3ProjectActiveSession,
  Task,
  WorkStallAction,
} from "@bitig/core";
import { useWorkStallsContext } from "../domain/work-stalls-context";
import { useDashboardRunActions } from "../hooks/useDashboardRunActions";
import type { WorkQueueView } from "../services/work-queue";
import type { WorkStallView } from "../services/work-stalls";
import { BacklogApprovals } from "./dashboard/BacklogApprovals";
import { DashboardConversations } from "./dashboard/DashboardConversations";
import { NeedsYou } from "./dashboard/NeedsYou";
import { NoProjectsSection, OverviewHeader } from "./dashboard/OverviewHeader";
import { QueueSummary } from "./dashboard/QueueSummary";
import { StatusChips } from "./dashboard/StatusChips";
import { useOverviewData, useOverviewWorkQueues } from "./dashboard/useOverviewData";
import { useT3Connected } from "./dashboard/useT3Connected";
import { WorkingNow } from "./dashboard/WorkingNow";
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
  /** Open work stalls supplied by the caller (tests); production reads them from `WorkStallsContext`. */
  readonly workStalls?: readonly WorkStallView[] | undefined;
  /** Overrides stall actions (`restart`, `skip`, `remove`) for tests. */
  readonly onStallAction?: ((stallId: string, action: WorkStallAction) => void) | undefined;
  /** The current time; tests pass a fixed one. */
  readonly now?: Date | undefined;
  /** T3 connection state supplied by the caller (tests); the dashboard and its conversations card check it themselves otherwise. */
  readonly t3Connected?: boolean | undefined;
  /** Summary cursor supplied by a test; production reads and updates it through `/api/me`. */
  readonly lastDismissedAt?: string | null | undefined;
  readonly onDismissSummary?: (() => Promise<string>) | undefined;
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

interface StallControls {
  readonly busyStallId: string | null;
  readonly stallActionError: string | null;
  readonly onStallAction: (stallId: string, action: WorkStallAction) => void;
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
  readonly stallControls: StallControls;
}

function summaryTaskIds(data: ReturnType<typeof useOverviewData>) {
  return {
    backlogApprovals: data.attention.filter((item) => item.reason === "awaiting_approval"),
    waitingTaskIds: data.attention
      .filter((item) => item.reason !== "awaiting_approval" && item.task !== undefined)
      .map((item) => item.key),
    stuckTaskIds: [
      ...data.workStalls.flatMap((stall) => (stall.taskId ? [stall.taskId] : [])),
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
  stallControls,
  backlogApprovals,
}: {
  readonly props: OverviewProps;
  readonly data: OverviewProjectsBodyProps["data"];
  readonly actions: OverviewProjectsBodyProps["actions"];
  readonly now: Date;
  readonly stallControls: StallControls;
  readonly backlogApprovals: ReturnType<typeof summaryTaskIds>["backlogApprovals"];
}) {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <NeedsYou
        items={data.attention}
        stalled={data.stalled}
        workStalls={data.workStalls}
        busyStallId={stallControls.busyStallId}
        stallActionError={stallControls.stallActionError}
        now={now}
        onArchiveTask={props.onArchiveTask}
        onRestartRun={actions.restartRun}
        onStartT3Thread={actions.startT3Thread}
        onStallAction={stallControls.onStallAction}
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
  stallControls,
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
        lastDismissedAt={props.lastDismissedAt}
        onDismiss={props.onDismissSummary}
      />
      <StatusChips needsYou={data.needsYouCounts} working={data.working.length} queues={workQueues} />
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:items-start">
        <DashboardAttentionSections
          props={props}
          data={data}
          actions={actions}
          now={now}
          stallControls={stallControls}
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

function buildStallControls(
  stallsCtx: ReturnType<typeof useWorkStallsContext>,
  override?: (stallId: string, action: WorkStallAction) => void,
): StallControls {
  return {
    busyStallId: stallsCtx.busyStallId,
    stallActionError: stallsCtx.actionError,
    onStallAction: (stallId, action) => {
      if (override) override(stallId, action);
      else void stallsCtx.actOnStall(stallId, action);
    },
  };
}

export function Overview(props: OverviewProps) {
  const { mode, projects = [], tasks = [], queues, now = new Date(), t3Connected } = props;
  const t3Available = mode === "cloudflare";
  const connection = useT3Connected(t3Available, t3Connected);
  const workQueues = useOverviewWorkQueues(t3Available, queues);
  const stallsCtx = useWorkStallsContext();
  const stallControls = buildStallControls(stallsCtx, props.onStallAction);
  const data = useOverviewData({
    t3Available,
    projects,
    tasks,
    agentRuns: props.agentRuns,
    activeSessions: props.activeSessions,
    workStalls: props.workStalls ?? stallsCtx.stalls,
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
          stallControls={stallControls}
        />
      )}
    </div>
  );
}
