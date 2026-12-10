import { Archive, ExternalLink, RotateCcw, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { Task } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { taskHref } from "../../routing/router";
import { T3GitBadges } from "../tasks/T3GitBadges";
import type { AttentionItem, AttentionReason } from "./dashboard-model";

const REASON_LABELS: Record<AttentionReason, string> = {
  thread_waiting: "Agent is waiting for you",
  needs_human: "Question for you",
  silent_run: "Agent went silent",
  agent_stopped: "Agent stopped",
  review_done: "Ready for review",
  awaiting_approval: "Awaiting approval",
};

const STOPPED_LABELS: Readonly<Record<string, string>> = {
  finished: "Agent finished",
  failed: "Agent failed",
  stopped: "Agent stopped",
};

const REASON_CHIP_CLASSES: Record<AttentionReason, string> = {
  thread_waiting: "border-danger/40 bg-danger-soft text-danger",
  needs_human: "border-accent/40 bg-accent-soft text-accent-ink",
  silent_run: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  agent_stopped: "border-rule-strong bg-paper-3 text-ink",
  review_done: "border-ok/40 bg-ok-soft text-ok",
  awaiting_approval: "border-rule-strong bg-paper-3 text-ink",
};

const OPEN_TASK_LABELS: Record<AttentionReason, string> = {
  thread_waiting: "Respond",
  needs_human: "Answer",
  silent_run: "Open",
  agent_stopped: "Review",
  review_done: "Open",
  awaiting_approval: "Open",
};

const BUTTON_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus";

const SINCE_PREFIXES: Partial<Record<AttentionReason, string>> = {
  awaiting_approval: " · in Backlog since ",
  silent_run: " · silent since ",
};

const RESTART_BUTTON_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-2xs font-semibold text-amber-800 transition-colors hover:bg-amber-500/20 focus-visible:outline-focus disabled:opacity-60 dark:text-amber-300";

const APPROVE_BUTTON_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-ok/30 bg-ok-soft px-2 py-1 text-2xs font-semibold text-ok transition-colors hover:bg-paper-2 focus-visible:outline-focus";

function reasonLabel(item: AttentionItem): string {
  if (item.reason === "agent_stopped" && item.detail !== undefined) {
    return STOPPED_LABELS[item.detail] ?? REASON_LABELS.agent_stopped;
  }
  return REASON_LABELS[item.reason];
}

interface NeedsYouRowSummaryProps {
  readonly item: AttentionItem;
  readonly label: string;
  readonly href: string | undefined;
  readonly now: Date;
}

function NeedsYouRowSummary({ item, label, href, now }: NeedsYouRowSummaryProps) {
  const { code } = item;
  const sincePrefix = SINCE_PREFIXES[item.reason] ?? " · waiting since ";

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span
        className={`inline-flex w-fit items-center rounded-pill border px-2 py-0.5 text-2xs font-semibold ${REASON_CHIP_CLASSES[item.reason]}`}
      >
        {reasonLabel(item)}
      </span>
      {href === undefined ? (
        <span className="truncate text-sm font-semibold text-ink">{item.title}</span>
      ) : (
        <Link
          href={href}
          aria-label={label}
          className="flex min-w-0 items-baseline gap-2 text-sm font-semibold text-ink hover:text-accent-ink hover:underline"
        >
          {code && <span className="shrink-0 font-mono text-xs text-ink-3">{code}</span>}
          <span className="truncate">{item.title}</span>
        </Link>
      )}
      <span className="text-xs text-ink-3">
        {item.project?.name ?? "Unknown project"}
        {item.since && (
          <>
            {sincePrefix}
            <time dateTime={item.since} title={formatFullTimestamp(item.since)}>
              {formatTimeAgo(item.since, now)}
            </time>
          </>
        )}
      </span>
      <T3GitBadges
        branch={item.branch}
        headSha={item.headSha}
        diffStat={item.diffStat}
        pullRequestUrls={item.pullRequestUrls}
      />
    </div>
  );
}

/** The Restart action for a silent run that has its run ID, or `undefined` when the row offers none (BIT-393). */
function restartAction(
  item: AttentionItem,
  onRestartRun: ((taskId: string, runId: string) => Promise<void>) | undefined,
): (() => Promise<void>) | undefined {
  const { task, runId } = item;
  if (item.reason !== "silent_run" || task === undefined || runId === undefined || onRestartRun === undefined) {
    return undefined;
  }
  return () => onRestartRun(task.id, runId);
}

/** Restarts a silent run; shows its pending state, and a failure stays visible on the row (BIT-393). */
function RestartRunButton({ label, onRestart }: { readonly label: string; readonly onRestart: () => Promise<void> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  async function restart(): Promise<void> {
    setPending(true);
    setError(undefined);
    try {
      await onRestart();
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : "Could not restart this run");
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          void restart();
        }}
        aria-label={`Restart ${label}`}
        className={RESTART_BUTTON_CLASS}
      >
        <RotateCcw size={12} aria-hidden="true" />
        <span>{pending ? "Restarting" : "Restart"}</span>
      </button>
      {error !== undefined && (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      )}
    </>
  );
}

interface NeedsYouRowActionsProps {
  readonly item: AttentionItem;
  readonly label: string;
  readonly href: string | undefined;
  readonly onArchiveTask?: ((task: Task) => void) | undefined;
  readonly onApproveTask?: ((task: Task) => void) | undefined;
  readonly onRestartRun?: ((taskId: string, runId: string) => Promise<void>) | undefined;
}

function NeedsYouTaskButtons({
  item,
  label,
  onArchiveTask,
  onApproveTask,
  onRestartRun,
}: Pick<NeedsYouRowActionsProps, "item" | "label" | "onArchiveTask" | "onApproveTask" | "onRestartRun">) {
  const { task } = item;
  const canApprove = item.reason === "awaiting_approval" && task !== undefined && onApproveTask !== undefined;
  const canArchive = item.reason === "review_done" && task !== undefined && onArchiveTask !== undefined;
  const restart = restartAction(item, onRestartRun);
  return (
    <>
      {restart !== undefined && <RestartRunButton label={label} onRestart={restart} />}
      {canApprove && (
        <button
          type="button"
          onClick={() => {
            onApproveTask(task);
          }}
          aria-label={`Approve ${label}`}
          className={APPROVE_BUTTON_CLASS}
        >
          <ShieldCheck size={12} aria-hidden="true" />
          <span>Approve</span>
        </button>
      )}
      {canArchive && (
        <button
          type="button"
          onClick={() => {
            onArchiveTask(task);
          }}
          aria-label={`Archive ${item.title}`}
          className={BUTTON_CLASS}
        >
          <Archive size={12} aria-hidden="true" />
          <span>Archive</span>
        </button>
      )}
    </>
  );
}

function NeedsYouRowActions(props: NeedsYouRowActionsProps) {
  const { item, label, href } = props;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {item.threadLink && (
        <a
          href={item.threadLink}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${label} in T3`}
          className={BUTTON_CLASS}
        >
          <ExternalLink size={12} aria-hidden="true" />
          <span>{item.reason === "thread_waiting" ? "Answer in T3" : "Open thread"}</span>
        </a>
      )}
      <NeedsYouTaskButtons {...props} />
      {href !== undefined && (
        <Link href={href} aria-label={`${OPEN_TASK_LABELS[item.reason]}: ${label}`} className={BUTTON_CLASS}>
          {OPEN_TASK_LABELS[item.reason]}
        </Link>
      )}
    </div>
  );
}

function showAttentionDetail(item: AttentionItem): boolean {
  return Boolean(item.detail) && (item.reason === "needs_human" || item.reason === "thread_waiting");
}

interface NeedsYouRowProps {
  readonly item: AttentionItem;
  readonly now: Date;
  readonly locationHref: string;
  readonly onArchiveTask?: ((task: Task) => void) | undefined;
  readonly onApproveTask?: ((task: Task) => void) | undefined;
  readonly onRestartRun?: ((taskId: string, runId: string) => Promise<void>) | undefined;
}

export function NeedsYouRow({ item, now, locationHref, onArchiveTask, onApproveTask, onRestartRun }: NeedsYouRowProps) {
  const { task, code } = item;
  const label = code ? `${code} ${item.title}` : item.title;
  const href = task === undefined ? undefined : taskHref(code ?? task.id, locationHref);

  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-rule bg-paper-2 p-3" data-reason={item.reason}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <NeedsYouRowSummary item={item} label={label} href={href} now={now} />
        <NeedsYouRowActions
          item={item}
          label={label}
          href={href}
          onArchiveTask={onArchiveTask}
          onApproveTask={onApproveTask}
          onRestartRun={onRestartRun}
        />
      </div>
      {showAttentionDetail(item) && <p className="m-0 line-clamp-3 text-sm text-ink-2">{item.detail}</p>}
    </li>
  );
}
