import type { AgentRun, RunMilestone } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { RunApprovalActions } from "../RunApprovalActions";
import { RunStuckActions } from "../RunStuckActions";
import { milestoneView } from "./milestone-view";

/** The run when it still waits on the approval this milestone asked for. */
function waitingRun(milestone: RunMilestone, run: AgentRun | null | undefined): AgentRun | undefined {
  const { detail } = milestone;
  if (detail.kind !== "blocked" || !detail.approval || detail.approval.decision) return undefined;
  return run?.id === milestone.runId && run.awaitingApproval?.id === detail.approval.id ? run : undefined;
}

function MilestoneSummaryLine({
  updatedAt,
  view,
}: {
  readonly updatedAt: string;
  readonly view: ReturnType<typeof milestoneView>;
}) {
  const Icon = view.icon;
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle">
      <Icon size={12} aria-hidden="true" className={`shrink-0 ${view.iconClass}`} />
      <span className="truncate text-ink-2">{view.line}</span>
      <span aria-hidden="true">·</span>
      <time className="shrink-0" dateTime={updatedAt} title={formatFullTimestamp(updatedAt)}>
        {formatTimeAgo(updatedAt)}
      </time>
    </span>
  );
}

/**
 * One milestone as a single line, expandable when there is more to read. An approval the run still
 * waits on shows Approve / Reject under it.
 */
export function MilestoneRow({
  milestone,
  run,
}: {
  readonly milestone: RunMilestone;
  readonly run?: AgentRun | null | undefined;
}) {
  const view = milestoneView(milestone.detail);
  const awaiting = waitingRun(milestone, run);
  const line = <MilestoneSummaryLine updatedAt={milestone.updatedAt} view={view} />;

  return (
    <li data-testid="run-milestone" data-kind={milestone.detail.kind} className="min-w-0">
      {view.more.length === 0 ? (
        <div className="flex pl-4">{line}</div>
      ) : (
        <details>
          <summary className="flex cursor-pointer items-center gap-1 focus-visible:outline-focus">
            <span aria-hidden="true" className="w-3 shrink-0 text-center">
              ›
            </span>
            {line}
          </summary>
          <div className="ml-4 mt-1 border-l border-rule pl-3">
            {view.more.map((text, index) => (
              <p key={index} className="m-0 whitespace-pre-wrap break-words">
                {text}
              </p>
            ))}
          </div>
        </details>
      )}
      {awaiting && (
        <div className="mt-1 pl-4">
          <RunApprovalActions taskId={milestone.taskId} run={awaiting} />
        </div>
      )}
      {milestone.detail.kind === "stuck" && run?.id === milestone.runId && run.state === "working" && (
        <div className="pl-4">
          <RunStuckActions taskId={milestone.taskId} run={run} />
        </div>
      )}
    </li>
  );
}
