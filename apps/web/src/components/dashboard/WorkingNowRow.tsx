import { ExternalLink } from "lucide-react";
import { currentChecklistStep, taskCode, type Project, type Task } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { taskHref } from "../../routing/router";
import type { ResolvedProjectActiveSession } from "../projects/activeSessions";
import { T3GitBadges } from "../tasks/T3GitBadges";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../tasks/t3-run-state";
import { isPossiblyStuckSession } from "./dashboard-model";
import { WorkingSessionActions } from "./WorkingSessionActions";

const POSSIBLY_STUCK_LABEL = "possibly stuck";
const POSSIBLY_STUCK_BADGE_CLASSES = "border-danger/40 bg-danger-soft text-danger";
const STALE_LABEL = "stale";
const STALE_BADGE_CLASSES = "border-rule bg-paper text-ink-3";
const MARKED_DONE_LABEL = "marked done";
const MARKED_DONE_BADGE_CLASSES = "border-ok/40 bg-ok-soft text-ok";

function nextSubtask(task: Task | undefined): string | undefined {
  return currentChecklistStep(task?.checklist)?.text ?? task?.checklist?.find((item) => !item.done)?.text;
}

interface WaitingTarget {
  readonly ref: string;
  readonly code: string | undefined;
  readonly title: string | undefined;
  readonly threadLink: string | undefined;
}

function resolveWaitingTarget(
  session: ResolvedProjectActiveSession,
  tasksById: ReadonlyMap<string, Task>,
  projectsById: ReadonlyMap<string, Project>,
): WaitingTarget | undefined {
  if (session.state !== "waiting_subagent") return undefined;
  const waitingForId = session.waitingForTaskId;
  const waitingTask = waitingForId === undefined ? undefined : tasksById.get(waitingForId);
  const waitingProject = waitingTask === undefined ? undefined : projectsById.get(waitingTask.projectId);
  const derivedCode = waitingTask ? taskCode(waitingTask, waitingProject) : undefined;
  const code = session.waitingForTaskCode ?? derivedCode;
  const ref = code ?? waitingForId;
  if (ref === undefined) return undefined;
  return {
    ref,
    code,
    title: session.waitingForTaskTitle ?? waitingTask?.title,
    threadLink: session.waitingForThreadLink,
  };
}

interface WorkingSessionBadgesAndTitleProps {
  readonly session: ResolvedProjectActiveSession;
  readonly taskDone: boolean;
  readonly possiblyStuck: boolean;
  readonly label: string;
  readonly locationHref: string;
}

function WorkingSessionBadgesAndTitle(props: WorkingSessionBadgesAndTitleProps) {
  const { session, taskDone, possiblyStuck, label, locationHref } = props;
  const badgeClasses = possiblyStuck ? POSSIBLY_STUCK_BADGE_CLASSES : STATE_BADGE_CLASSES[session.state];
  const badgeLabel = possiblyStuck ? POSSIBLY_STUCK_LABEL : STATE_LABELS[session.state];

  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className={`shrink-0 rounded-pill border px-2 py-0.5 text-2xs font-semibold ${badgeClasses}`}>
        {badgeLabel}
      </span>
      {session.stale && (
        <span className={`shrink-0 rounded-pill border px-2 py-0.5 text-2xs font-semibold ${STALE_BADGE_CLASSES}`}>
          {STALE_LABEL}
        </span>
      )}
      {taskDone && (
        <span
          className={`shrink-0 rounded-pill border px-2 py-0.5 text-2xs font-semibold ${MARKED_DONE_BADGE_CLASSES}`}
        >
          {MARKED_DONE_LABEL}
        </span>
      )}
      {session.taskId === undefined ? (
        <span className="truncate text-sm font-semibold text-ink">{session.title}</span>
      ) : (
        <Link
          href={taskHref(session.taskCode ?? session.taskId, locationHref)}
          aria-label={label}
          className="flex min-w-0 items-baseline gap-2 text-sm font-semibold text-ink hover:text-accent-ink hover:underline"
        >
          {session.taskCode && <span className="shrink-0 font-mono text-xs text-ink-3">{session.taskCode}</span>}
          <span className="truncate">{session.title}</span>
        </Link>
      )}
    </div>
  );
}

function sincePrefix(session: ResolvedProjectActiveSession): string {
  if (session.state === "queued") return " · queued ";
  return session.startedAt ? " · started " : " · active ";
}

function WorkingSessionMetaLine({
  session,
  projectName,
  possiblyStuck,
  now,
}: {
  readonly session: ResolvedProjectActiveSession;
  readonly projectName: string;
  readonly possiblyStuck: boolean;
  readonly now: Date;
}) {
  const since = session.startedAt ?? session.updatedAt;
  return (
    <span className="text-xs text-ink-3">
      {projectName}
      {session.model && ` · ${session.model}`}
      {since && (
        <>
          {sincePrefix(session)}
          <time dateTime={since} title={formatFullTimestamp(since)}>
            {formatTimeAgo(since, now)}
          </time>
        </>
      )}
      {possiblyStuck && session.updatedAt && (
        <>
          {" · no update since "}
          <time dateTime={session.updatedAt} title={formatFullTimestamp(session.updatedAt)}>
            {formatTimeAgo(session.updatedAt, now)}
          </time>
        </>
      )}
    </span>
  );
}

function WaitingOnLine({ target, locationHref }: { readonly target: WaitingTarget; readonly locationHref: string }) {
  return (
    <p className="m-0 flex flex-wrap items-center gap-1.5 text-sm text-ink-2">
      <span className="font-semibold text-ink">Waiting on:</span>
      <Link
        href={taskHref(target.ref, locationHref)}
        className="inline-flex items-baseline gap-1 font-semibold text-accent-ink hover:underline"
      >
        <span className="font-mono text-xs">{target.code ? `#${target.code}` : target.ref}</span>
        {target.title && <span>{target.title}</span>}
      </Link>
      {target.threadLink && (
        <a
          href={target.threadLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-2xs font-medium text-accent-ink hover:underline"
        >
          <span>Child thread</span>
          <ExternalLink size={11} aria-hidden="true" />
        </a>
      )}
    </p>
  );
}

function resolveRowDetails(
  session: ResolvedProjectActiveSession,
  tasksById: ReadonlyMap<string, Task>,
  busyTaskId: string | null,
  actionErrors: Readonly<Record<string, string | undefined>>,
) {
  const taskId = session.taskId;
  const task = taskId === undefined ? undefined : tasksById.get(taskId);
  return {
    task,
    next: nextSubtask(task),
    label: session.taskCode ? `${session.taskCode} ${session.title}` : session.title,
    isTaskBusy: taskId !== undefined && busyTaskId === taskId,
    taskError: taskId !== undefined ? actionErrors[taskId] : undefined,
  };
}

interface WorkingNowRowProps {
  readonly session: ResolvedProjectActiveSession;
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly now: Date;
  readonly locationHref: string;
  readonly busyTaskId: string | null;
  readonly actionErrors: Readonly<Record<string, string | undefined>>;
  readonly onRunAction: (taskId: string, action: (id: string) => Promise<void>) => void;
  readonly onDispatchQueuedRun: ((taskId: string) => Promise<void>) | undefined;
  readonly onCancelQueuedRun: ((taskId: string) => Promise<void>) | undefined;
  readonly onStopRun: ((taskId: string) => Promise<void>) | undefined;
}

export function WorkingNowRow(props: WorkingNowRowProps) {
  const { session, projectsById, tasksById, now, locationHref } = props;
  const details = resolveRowDetails(session, tasksById, props.busyTaskId, props.actionErrors);
  const projectName = projectsById.get(session.projectId)?.name ?? "Unknown project";
  const waitingTarget = resolveWaitingTarget(session, tasksById, projectsById);
  const possiblyStuck = isPossiblyStuckSession(session, now);

  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-rule bg-paper-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <WorkingSessionBadgesAndTitle
          session={session}
          taskDone={details.task?.status === "done"}
          possiblyStuck={possiblyStuck}
          label={details.label}
          locationHref={locationHref}
        />
        <WorkingSessionActions
          session={session}
          checklist={details.task?.checklist}
          possiblyStuck={possiblyStuck}
          isTaskBusy={details.isTaskBusy}
          label={details.label}
          onRunAction={props.onRunAction}
          onDispatchQueuedRun={props.onDispatchQueuedRun}
          onCancelQueuedRun={props.onCancelQueuedRun}
          onStopRun={props.onStopRun}
        />
      </div>
      {details.taskError && (
        <p role="alert" className="m-0 text-xs text-danger">
          {details.taskError}
        </p>
      )}
      <WorkingSessionMetaLine session={session} projectName={projectName} possiblyStuck={possiblyStuck} now={now} />
      <T3GitBadges
        branch={session.branch}
        headSha={session.headSha}
        diffStat={session.diffStat}
        pullRequestUrls={session.pullRequestUrls}
      />
      {waitingTarget !== undefined && <WaitingOnLine target={waitingTarget} locationHref={locationHref} />}
      {details.next !== undefined && (
        <p className="m-0 text-sm text-ink-2">
          <span className="font-semibold text-ink">Next:</span> {details.next}
        </p>
      )}
    </li>
  );
}
