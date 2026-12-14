import { Play, TimerOff } from "lucide-react";
import { useState } from "react";
import type { Task, WorkStallAction } from "@bitig/core";
import { useOptionalAuth } from "../../auth/useAuth";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { hrefFor, taskHref, useLocationHref } from "../../routing/router";
import type { WorkStallView } from "../../services/work-stalls";
import { StalledActionButtons, StalledBadge } from "../tasks/StalledStatus";
import type { StalledTask } from "./dashboard-model";

interface StalledProps {
  readonly stalled: readonly StalledTask[];
  readonly workStalls?: readonly WorkStallView[] | undefined;
  readonly busyStallId?: string | null | undefined;
  readonly stallActionError?: string | null | undefined;
  readonly now: Date;
  /**
   * Starts a T3 thread for a task that never had one. Rejections are shown on the row, e.g. an
   * unmapped project or a missing T3 connection.
   */
  readonly onStartT3Thread?: ((task: Task) => Promise<void>) | undefined;
  readonly onStallAction?: ((stallId: string, action: WorkStallAction) => void) | undefined;
}

type StartState = { readonly kind: "starting" } | { readonly kind: "failed"; readonly message: string };

const UNKNOWN_START_FAILURE = "Could not start T3 thread";

const BUTTON_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-50 focus-visible:outline-focus";

function updateStartState(
  prev: ReadonlyMap<string, StartState>,
  taskId: string,
  state: StartState | undefined,
): Map<string, StartState> {
  const next = new Map(prev);
  if (state === undefined) next.delete(taskId);
  else next.set(taskId, state);
  return next;
}

function startFailureMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : UNKNOWN_START_FAILURE;
}

function StalledStartButton({
  task,
  label,
  isStarting,
  onStart,
}: {
  readonly task: Task;
  readonly label: string;
  readonly isStarting: boolean;
  readonly onStart: (task: Task) => void;
}) {
  return (
    <button
      type="button"
      disabled={isStarting}
      onClick={() => {
        onStart(task);
      }}
      aria-label={`Start ${label} in T3`}
      className={BUTTON_CLASS}
    >
      <Play size={12} aria-hidden="true" />
      <span>{isStarting ? "Starting…" : "Start in T3"}</span>
    </button>
  );
}

function workStallDisplay(stall: WorkStallView, locationHref: string) {
  const isQueue = stall.subject === "queue" || stall.taskId === null;
  const href = isQueue
    ? hrefFor({ name: "queue" })
    : taskHref(stall.taskCode ?? stall.taskId ?? stall.subjectId, locationHref);
  const title = isQueue ? "Work queue" : (stall.taskTitle ?? stall.taskCode ?? stall.subjectId);
  const code = !isQueue ? stall.taskCode : undefined;
  return { isQueue, href, title, code, label: code ? `${code} ${title}` : title };
}

interface WorkStallRowProps {
  readonly stall: WorkStallView;
  readonly now: Date;
  readonly locationHref: string;
  readonly busy: boolean;
  readonly canAct: boolean;
  readonly onAction?: ((stallId: string, action: WorkStallAction) => void) | undefined;
}

function WorkStallRow({ stall, now, locationHref, busy, canAct, onAction }: WorkStallRowProps) {
  const display = workStallDisplay(stall, locationHref);
  return (
    <li className="flex flex-col gap-2 rounded-md border border-danger/30 bg-paper-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Link
            href={display.href}
            aria-label={display.label}
            className="flex min-w-0 items-baseline gap-2 text-sm font-semibold text-ink hover:text-accent-ink hover:underline"
          >
            {display.code && <span className="shrink-0 font-mono text-xs text-ink-3">{display.code}</span>}
            <span className="truncate">{display.title}</span>
          </Link>
          <StalledBadge reason={stall.reason} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onAction && <StalledActionButtons stall={stall} busy={busy} canAct={canAct} onAction={onAction} />}
          {stall.queueId && !display.isQueue && (
            <Link href={hrefFor({ name: "queue" })} className={BUTTON_CLASS}>
              Queue
            </Link>
          )}
          <Link href={display.href} aria-label={`Open ${display.label}`} className={BUTTON_CLASS}>
            Open
          </Link>
        </div>
      </div>
      <p className="m-0 break-words text-xs text-ink-2">{stall.reason}</p>
      <span className="text-xs text-ink-3">
        {"Stalled "}
        <time dateTime={stall.since} title={formatFullTimestamp(stall.since)}>
          {formatTimeAgo(stall.since, now)}
        </time>
      </span>
    </li>
  );
}

interface StalledRowProps {
  readonly item: StalledTask;
  readonly now: Date;
  readonly locationHref: string;
  readonly startState: StartState | undefined;
  readonly onStart?: ((task: Task) => void) | undefined;
}

function StalledRow({ item, now, locationHref, startState, onStart }: StalledRowProps) {
  const { task, project, code, idleSince, lastRun } = item;
  const label = code ? `${code} ${task.title}` : task.title;
  const href = taskHref(code ?? task.id, locationHref);
  const canStart = lastRun === undefined && onStart !== undefined;
  return (
    <li className="flex flex-col gap-1 rounded-md border border-rule bg-paper-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Link
          href={href}
          aria-label={label}
          className="flex min-w-0 items-baseline gap-2 text-sm font-semibold text-ink hover:text-accent-ink hover:underline"
        >
          {code && <span className="shrink-0 font-mono text-xs text-ink-3">{code}</span>}
          <span className="truncate">{task.title}</span>
        </Link>
        <div className="flex items-center gap-2">
          {canStart && (
            <StalledStartButton
              task={task}
              label={label}
              isStarting={startState?.kind === "starting"}
              onStart={onStart}
            />
          )}
          <Link href={href} aria-label={`Open ${label}`} className={BUTTON_CLASS}>
            Open
          </Link>
        </div>
      </div>
      <span className="text-xs text-ink-3">
        {project.name}
        {" · last update "}
        <time dateTime={idleSince} title={formatFullTimestamp(idleSince)}>
          {formatTimeAgo(idleSince, now)}
        </time>
        {lastRun !== undefined && " · T3 host offline"}
      </span>
      {startState?.kind === "failed" && (
        <p role="alert" className="m-0 text-xs text-danger">
          {startState.message}
        </p>
      )}
    </li>
  );
}

function StalledHeader({ totalCount, error }: { readonly totalCount: number; readonly error: string | null }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <TimerOff size={16} className="text-danger" aria-hidden="true" />
        <h3 id="stalled-heading" className="m-0 font-display text-base font-semibold text-ink">
          Stalled
        </h3>
        <span className="rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs font-semibold text-ink-2">
          {totalCount}
        </span>
        <span className="text-xs text-ink-3">Nothing running can move this work forward</span>
      </div>
      {error && (
        <p role="alert" className="m-0 text-xs text-danger">
          {error}
        </p>
      )}
    </>
  );
}

function useStalledTaskStarter(onStartT3Thread?: (task: Task) => Promise<void>) {
  const [startStates, setStartStates] = useState<ReadonlyMap<string, StartState>>(new Map());
  const startHandler = onStartT3Thread
    ? (task: Task) => {
        setStartStates((prev) => updateStartState(prev, task.id, { kind: "starting" }));
        void onStartT3Thread(task)
          .then(() => {
            setStartStates((prev) => updateStartState(prev, task.id, undefined));
          })
          .catch((error: unknown) => {
            setStartStates((prev) =>
              updateStartState(prev, task.id, { kind: "failed", message: startFailureMessage(error) }),
            );
          });
      }
    : undefined;
  return { startStates, startHandler };
}

/** The Stalled group of Needs you: server-detected work stalls plus idle in-progress tasks. */
export function Stalled({
  stalled,
  workStalls = [],
  busyStallId = null,
  stallActionError = null,
  now,
  onStartT3Thread,
  onStallAction,
}: StalledProps) {
  const locationHref = useLocationHref();
  const auth = useOptionalAuth();
  const canAct = auth?.currentRole !== "viewer";
  const { startStates, startHandler } = useStalledTaskStarter(onStartT3Thread);
  const totalCount = workStalls.length + stalled.length;
  if (totalCount === 0) return null;

  return (
    <section aria-labelledby="stalled-heading" className="flex flex-col gap-2">
      <StalledHeader totalCount={totalCount} error={stallActionError} />
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Stalled tasks">
        {workStalls.map((stall) => (
          <WorkStallRow
            key={stall.id}
            stall={stall}
            now={now}
            locationHref={locationHref}
            busy={busyStallId === stall.id}
            canAct={canAct}
            onAction={onStallAction}
          />
        ))}
        {stalled.map((item) => (
          <StalledRow
            key={item.task.id}
            item={item}
            now={now}
            locationHref={locationHref}
            startState={startStates.get(item.task.id)}
            onStart={startHandler}
          />
        ))}
      </ul>
    </section>
  );
}
