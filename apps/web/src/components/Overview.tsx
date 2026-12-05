import type { AgentRun, Project, ProjectT3Thread, StorageMode, T3ProjectActiveSession, Task } from "@bitig/core";
import { useEffect, useMemo, useState } from "react";
import { useDashboardRunActions } from "../hooks/useDashboardRunActions";
import { useT3Runs } from "../hooks/useT3Runs";
import { Link } from "../routing/Link";
import { hrefFor } from "../routing/router";
import { fetchWorkQueues, type WorkQueueView } from "../services/work-queue";
import { DashboardConversations } from "./dashboard/DashboardConversations";
import {
  buildAttentionItems,
  countNeedsYou,
  findStalledTasks,
  workingSessions,
} from "./dashboard/dashboard-model";
import { NeedsYou } from "./dashboard/NeedsYou";
import { QueueSummary } from "./dashboard/QueueSummary";
import { StatusChips } from "./dashboard/StatusChips";
import { useT3Connected } from "./dashboard/useT3Connected";
import { WorkingNow } from "./dashboard/WorkingNow";
import { resolveWorkspaceActiveSessions } from "./projects/activeSessions";
import { WhereYouLeftOff } from "./WhereYouLeftOff";

interface OverviewProps {
  readonly mode: StorageMode;
  /** Projects shown on the dashboard (not archived). */
  readonly projects?: readonly Project[];
  readonly tasks?: readonly Task[];
  readonly onArchiveTask?: (task: Task) => void;
  /** Approves a Backlog task from the Awaiting approval group (the task view's Approve action). */
  readonly onApproveTask?: (task: Task) => void;
  /** Overrides the T3 launch from the Stalled group; defaults to the Worker API in `cloudflare` mode. */
  readonly onStartT3Thread?: (task: Task) => Promise<void>;
  /** Overrides dispatching a queued run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onDispatchQueuedRun?: (taskId: string) => Promise<void>;
  /** Overrides cancelling a queued run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onCancelQueuedRun?: (taskId: string) => Promise<void>;
  /** Overrides stopping a possibly stuck run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onStopRun?: (taskId: string) => Promise<void>;
  /** T3 runs and sessions supplied by the caller (tests); the dashboard loads them itself otherwise. */
  readonly agentRuns?: readonly AgentRun[];
  readonly activeSessions?: readonly T3ProjectActiveSession[];
  /** Conversations supplied by the caller (tests); DashboardConversations loads them otherwise (#BIT-274). */
  readonly conversations?: readonly ProjectT3Thread[];
  /** Work queues supplied by the caller (tests); the dashboard loads them itself otherwise. */
  readonly queues?: readonly WorkQueueView[];
  /** The current time; tests pass a fixed one. */
  readonly now?: Date;
  /** T3 connection state supplied by the caller (tests); the dashboard and its conversations card check it themselves otherwise. */
  readonly t3Connected?: boolean;
}

/**
 * The worker reconciles thread states with the T3 host only when runs are read, so the dashboard
 * polls to notice a thread that starts waiting on the person.
 */
export const DASHBOARD_T3_POLL_INTERVAL_MS = 30_000;

export function Overview({
  mode,
  projects = [],
  tasks = [],
  onArchiveTask,
  onApproveTask,
  onStartT3Thread,
  onDispatchQueuedRun,
  onCancelQueuedRun,
  onStopRun,
  agentRuns,
  activeSessions,
  conversations,
  queues,
  now = new Date(),
  t3Connected,
}: OverviewProps) {
  const t3Available = mode === "cloudflare";
  const suppliedRuns = agentRuns !== undefined || activeSessions !== undefined;
  const t3Runs = useT3Runs({
    enabled: t3Available && !suppliedRuns,
    pollIntervalMs: DASHBOARD_T3_POLL_INTERVAL_MS,
  });
  const runs = agentRuns ?? t3Runs.runs;
  const sessionsInput = activeSessions ?? t3Runs.activeSessions;

  const connection = useT3Connected(t3Available, t3Connected);

  const queuesSupplied = queues !== undefined;
  const [loadedQueues, setLoadedQueues] = useState<readonly WorkQueueView[]>([]);
  useEffect(() => {
    if (!t3Available || queuesSupplied) return;
    const controller = new AbortController();
    fetchWorkQueues(controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) setLoadedQueues(loaded);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Could not load the work queues", error);
      });
    return () => {
      controller.abort();
    };
  }, [t3Available, queuesSupplied]);
  const workQueues = queues ?? loadedQueues;

  const sessions = useMemo(
    () => resolveWorkspaceActiveSessions(projects, tasks, runs, sessionsInput),
    [projects, tasks, runs, sessionsInput],
  );
  const dashboardInput = useMemo(() => ({ projects, tasks, runs, sessions }), [projects, tasks, runs, sessions]);
  const attention = useMemo(() => buildAttentionItems(dashboardInput), [dashboardInput]);
  const working = useMemo(() => workingSessions(sessions), [sessions]);
  const nowTime = now.getTime();
  const stalled = useMemo(() => findStalledTasks(dashboardInput, new Date(nowTime)), [dashboardInput, nowTime]);
  const needsYouCounts = useMemo(() => countNeedsYou(attention, stalled), [attention, stalled]);

  const { startT3Thread, dispatchQueuedRun, cancelQueuedRun, stopRun } = useDashboardRunActions({
    mode,
    onStartT3Thread,
    onDispatchQueuedRun,
    onCancelQueuedRun,
    onStopRun,
  });

  return (
    <div className="flex flex-col gap-8">
      {t3Available && connection === "disconnected" && (
        <section
          aria-label="T3 connection"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-accent-soft px-4 py-2 text-sm text-ink-2"
        >
          <p className="m-0">Connect a T3 host to let agents work on your tasks.</p>
          <Link
            href={hrefFor({ name: "settings" })}
            className="font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
          >
            Connect T3
          </Link>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="m-0 font-display text-display font-bold tracking-tight text-ink leading-tight">Overview</h1>
        {t3Available && projects.length > 0 && (
          <Link
            href={hrefFor({ name: "queue", focusPrompt: true })}
            className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-colors hover:bg-accent-ink focus-visible:outline-focus"
          >
            Start work
          </Link>
        )}
      </div>

      {projects.length === 0 ? (
        <section
          aria-labelledby="projects-heading"
          className="flex flex-col gap-3 rounded-lg bg-accent-soft px-6 py-6"
        >
          <h2 id="projects-heading" className="m-0 font-display text-xl font-semibold text-ink">
            No projects yet
          </h2>
          <p className="m-0 text-ink-2">
            Ask your agent over MCP to run <code>create_project</code>, or open{" "}
            <Link href={hrefFor({ name: "projects" })} className="font-semibold text-accent-ink hover:underline">
              Projects
            </Link>{" "}
            to create one manually.
          </p>
        </section>
      ) : (
        <>
          <StatusChips needsYou={needsYouCounts} working={working.length} queues={workQueues} />
          {/* DOM order is the mobile order: Needs you, Working, Queue summary, then Recent. */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:items-start">
            <div className="flex min-w-0 flex-col gap-8">
              <NeedsYou
                items={attention}
                stalled={stalled}
                now={now}
                onArchiveTask={onArchiveTask}
                onApproveTask={onApproveTask}
                onStartT3Thread={startT3Thread}
              />
            </div>
            {t3Available && (
              <div className="flex min-w-0 flex-col gap-8">
                <WorkingNow
                  sessions={working}
                  projects={projects}
                  tasks={tasks}
                  now={now}
                  isLoading={!suppliedRuns && t3Runs.isLoading}
                  error={suppliedRuns ? null : t3Runs.error}
                  hostErrors={suppliedRuns ? [] : t3Runs.hostErrors}
                  onRetry={() => {
                    void t3Runs.refresh();
                  }}
                  onDispatchQueuedRun={dispatchQueuedRun}
                  onCancelQueuedRun={cancelQueuedRun}
                  onStopRun={stopRun}
                />
                <QueueSummary queues={workQueues} />
                <DashboardConversations
                  enabled={t3Available}
                  projects={projects}
                  t3Connected={t3Connected}
                  threads={conversations}
                  now={now}
                />
              </div>
            )}
          </div>
          <WhereYouLeftOff projects={projects} tasks={tasks} />
        </>
      )}
    </div>
  );
}
