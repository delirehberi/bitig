import { useState } from "react";
import { ExternalLink, Play, Square, Terminal } from "lucide-react";
import type { ActiveAgentRunState } from "@bitig/core";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { Link } from "../../routing/Link";
import { taskHref, useLocationHref } from "../../routing/router";
import { dispatchTaskT3Run, stopTaskT3Run } from "../../services/t3";
import { T3GitBadges } from "../tasks/T3GitBadges";
import type { ResolvedProjectActiveSession } from "./activeSessions";
import { OrphanSessionControls, type OrphanActions } from "./OrphanSessionControls";
import { useOrphanSessionSettle } from "./useOrphanSessionSettle";

const SESSION_STATE_LABELS: Record<ActiveAgentRunState, string> = {
  queued: "queued",
  working: "working",
  waiting_for_approval: "waiting for approval",
  waiting_subagent: "waiting for subagent",
  limited: "paused until a provider is available",
};

const SESSION_BADGE_CLASSES: Record<ActiveAgentRunState, string> = {
  queued: "border-accent/40 bg-accent-soft text-accent-ink",
  working: "border-accent/40 bg-accent-soft text-accent-ink",
  waiting_for_approval: "border-danger/40 bg-danger-soft text-danger",
  waiting_subagent: "border-accent/40 bg-accent-soft text-accent-ink",
  limited: "border-danger/40 bg-danger-soft text-danger",
};

function useQueuedSessionActions() {
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  async function runTaskAction(taskId: string, action: typeof dispatchTaskT3Run) {
    setBusyTaskId(taskId);
    try {
      const updated = await action(taskId);
      if (updated.run) {
        dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
      }
    } catch {
      // Errors surface on the task page or next refresh
    } finally {
      setBusyTaskId(null);
    }
  }

  return {
    busyTaskId,
    dispatchQueued: (taskId: string) => runTaskAction(taskId, dispatchTaskT3Run),
    cancelQueued: (taskId: string) => runTaskAction(taskId, stopTaskT3Run),
  };
}

interface SessionWaitingInfoProps {
  readonly session: ResolvedProjectActiveSession;
  readonly locationHref: string;
  readonly onNavigateTask: (() => void) | undefined;
}

function SessionWaitingInfo({ session, locationHref, onNavigateTask }: SessionWaitingInfoProps) {
  const waitingCode = session.waitingForTaskCode;
  const waitingRef = waitingCode ?? session.waitingForTaskId;
  if (session.state !== "waiting_subagent" || !waitingRef) return null;

  return (
    <span className="inline-flex items-baseline gap-1 text-2xs text-ink-3">
      <span>waiting on</span>
      <Link
        href={taskHref(waitingRef, locationHref)}
        onClick={() => {
          onNavigateTask?.();
        }}
        className="font-mono font-semibold text-accent-ink hover:underline"
      >
        {waitingCode ? `#${waitingCode}` : waitingRef}
      </Link>
      {session.waitingForThreadLink && (
        <a
          href={session.waitingForThreadLink}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${waitingCode ?? waitingRef} in T3`}
          className="inline-flex items-center gap-0.5 text-accent-ink hover:underline"
        >
          <span>thread</span>
          <ExternalLink size={10} aria-hidden="true" />
        </a>
      )}
    </span>
  );
}

interface SessionTitleBlockProps {
  readonly session: ResolvedProjectActiveSession;
  readonly locationHref: string;
  readonly onNavigateTask: (() => void) | undefined;
}

function SessionTitleBlock({ session, locationHref, onNavigateTask }: SessionTitleBlockProps) {
  const sessionTaskId = session.taskId;
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-1.5">
      {sessionTaskId ? (
        <Link
          href={taskHref(session.taskCode ?? sessionTaskId, locationHref)}
          onClick={() => {
            onNavigateTask?.();
          }}
          className="flex min-w-0 items-baseline gap-1.5 font-semibold text-ink hover:text-accent-ink hover:underline"
        >
          {session.taskCode && <span className="shrink-0 font-mono text-2xs text-ink-3">{session.taskCode}</span>}
          <span className="truncate">{session.title}</span>
        </Link>
      ) : (
        <span className="truncate font-semibold text-ink">{session.title}</span>
      )}
      <SessionWaitingInfo session={session} locationHref={locationHref} onNavigateTask={onNavigateTask} />
    </div>
  );
}

interface QueuedSessionButtonsProps {
  readonly taskId: string;
  readonly isBusy: boolean;
  readonly onDispatch: (taskId: string) => Promise<void>;
  readonly onCancel: (taskId: string) => Promise<void>;
}

function QueuedSessionButtons({ taskId, isBusy, onDispatch, onCancel }: QueuedSessionButtonsProps) {
  return (
    <>
      <button
        type="button"
        disabled={isBusy}
        onClick={(e) => {
          e.stopPropagation();
          void onDispatch(taskId);
        }}
        className="inline-flex items-center gap-0.5 rounded-pill border border-accent/40 bg-paper px-2 py-0.5 text-2xs font-semibold text-accent-ink hover:bg-accent-soft disabled:opacity-50"
      >
        <Play size={10} aria-hidden="true" />
        <span>Dispatch now</span>
      </button>
      <button
        type="button"
        disabled={isBusy}
        onClick={(e) => {
          e.stopPropagation();
          void onCancel(taskId);
        }}
        className="inline-flex items-center gap-0.5 rounded-pill border border-danger/40 bg-paper px-2 py-0.5 text-2xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50"
      >
        <Square size={10} aria-hidden="true" />
        <span>Cancel queued run</span>
      </button>
    </>
  );
}

interface ProjectActiveSessionRowProps {
  readonly session: ResolvedProjectActiveSession;
  readonly locationHref: string;
  readonly busyTaskId: string | null;
  readonly onNavigateTask: (() => void) | undefined;
  readonly onDispatch: (taskId: string) => Promise<void>;
  readonly onCancel: (taskId: string) => Promise<void>;
  readonly orphan: OrphanActions;
}

function ProjectActiveSessionRow(props: ProjectActiveSessionRowProps) {
  const { session, locationHref, busyTaskId, onNavigateTask, onDispatch, onCancel, orphan } = props;
  const sessionTaskId = session.taskId;
  const isTaskBusy = sessionTaskId !== undefined && busyTaskId === sessionTaskId;

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <SessionTitleBlock session={session} locationHref={locationHref} onNavigateTask={onNavigateTask} />
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <T3GitBadges
          branch={session.branch}
          headSha={session.headSha}
          diffStat={session.diffStat}
          pullRequestUrls={session.pullRequestUrls}
        />
        <span
          className={`inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-2xs font-semibold ${SESSION_BADGE_CLASSES[session.state]}`}
        >
          {SESSION_STATE_LABELS[session.state]}
          {session.model ? ` · ${session.model}` : ""}
        </span>
        <OrphanSessionControls session={session} orphan={orphan} />
        {session.state === "queued" && sessionTaskId && (
          <QueuedSessionButtons
            taskId={sessionTaskId}
            isBusy={isTaskBusy}
            onDispatch={onDispatch}
            onCancel={onCancel}
          />
        )}
        {session.link && (
          <a
            href={session.link}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${session.taskCode ?? session.title} in T3`}
            title="Open in T3"
            className="inline-flex items-center gap-0.5 rounded-pill border border-rule bg-paper px-1.5 py-0.5 text-2xs font-medium text-accent-ink hover:bg-paper-3"
          >
            <span>T3</span>
            <ExternalLink size={10} aria-hidden="true" />
          </a>
        )}
      </div>
    </li>
  );
}

interface ProjectActiveSessionsListProps {
  readonly projectId: string;
  readonly sessions: readonly ResolvedProjectActiveSession[];
  readonly onNavigateTask?: (() => void) | undefined;
}

export function ProjectActiveSessionsList({ projectId, sessions, onNavigateTask }: ProjectActiveSessionsListProps) {
  const locationHref = useLocationHref();
  const { busyTaskId, dispatchQueued, cancelQueued } = useQueuedSessionActions();
  const orphanSettle = useOrphanSessionSettle();
  const visibleSessions = sessions.filter((session) => !orphanSettle.settledThreadIds.has(session.threadId));
  if (visibleSessions.length === 0) return null;

  return (
    <div
      data-testid={`project-t3-sessions-${projectId}`}
      className="mt-3 flex flex-col gap-1.5 rounded-md border border-rule bg-paper-2 p-2.5"
    >
      <div className="flex items-center justify-between gap-2 text-2xs font-semibold uppercase tracking-wider text-ink-3">
        <span className="inline-flex items-center gap-1">
          <Terminal size={12} aria-hidden="true" />
          {visibleSessions.length === 1
            ? "Active T3 session"
            : `Active T3 sessions (${String(visibleSessions.length)})`}
        </span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {visibleSessions.map((session) => (
          <ProjectActiveSessionRow
            key={session.threadId}
            session={session}
            locationHref={locationHref}
            busyTaskId={busyTaskId}
            onNavigateTask={onNavigateTask}
            onDispatch={dispatchQueued}
            onCancel={cancelQueued}
            orphan={orphanSettle}
          />
        ))}
      </ul>
    </div>
  );
}
