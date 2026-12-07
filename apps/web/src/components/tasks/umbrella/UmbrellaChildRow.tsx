import { Check, ExternalLink, Gauge, GitMerge, Square } from "lucide-react";
import { T3_SHORT_SHA_LENGTH, type UmbrellaChildItem } from "@bitig/core";
import { Link } from "../../../routing/Link";
import { taskHref } from "../../../routing/router";
import { cleanT3Link } from "../../projects/activeSessions";
import { T3GitBadges } from "../T3GitBadges";
import {
  describeChildState,
  formatTierAndModel,
  isChildFinished,
  SKIP_REASON_LABELS,
} from "./umbrella-children-model";

function ChildMergeBadge({ merged, mergedSha }: {
  readonly merged: boolean;
  readonly mergedSha: string | undefined;
}) {
  if (!merged) {
    return (
      <span className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-3">
        Not merged
      </span>
    );
  }
  const title = mergedSha ? `Merged at ${mergedSha}` : "Merged into umbrella worktree";
  const shortSha = mergedSha ? ` · ${mergedSha.slice(0, T3_SHORT_SHA_LENGTH)}` : "";
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1 rounded-pill border border-ok/30 bg-ok-soft px-2 py-0.5 font-mono text-2xs font-semibold text-ok"
    >
      <GitMerge size={10} aria-hidden="true" />
      <span>Merged{shortSha}</span>
    </span>
  );
}

function hasChildMetadata(
  child: UmbrellaChildItem,
  tier: string | undefined,
  modelSummary: string | undefined,
): boolean {
  if (tier !== undefined || modelSummary !== undefined) return true;
  if (child.branch !== undefined || child.headSha !== undefined || child.diffStat !== undefined) return true;
  return Boolean(child.pullRequestUrls && child.pullRequestUrls.length > 0);
}

function ChildMetadataRow({ child }: { readonly child: UmbrellaChildItem }) {
  const { tier, modelSummary } = formatTierAndModel(child);
  if (!hasChildMetadata(child, tier, modelSummary)) return null;
  const hasRun = child.runState !== undefined;
  const nextRunSummary =
    hasRun && (child.nextRunLevelLabel !== undefined || child.nextRunModel !== undefined)
      ? [child.nextRunLevelLabel, child.nextRunModel].filter(Boolean).join(" · ")
      : undefined;

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-2">
      {tier && (
        <span
          title="Resolved run tier"
          className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper-2 px-2 py-0.5 font-semibold text-ink-2"
        >
          <Gauge size={10} aria-hidden="true" />
          <span>{tier}</span>
        </span>
      )}
      {modelSummary && (
        <span
          title={hasRun ? "Model of the last run" : "Resolved model"}
          className="rounded border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2"
        >
          {hasRun && <span className="mr-1 font-sans text-ink-3">last run</span>}
          {modelSummary}
        </span>
      )}
      {nextRunSummary && (
        <span
          title="Level and model the run profile resolves to for the next run"
          className="rounded border border-dashed border-rule px-1.5 py-0.5 text-ink-2"
        >
          <span className="mr-1 text-ink-3">next run</span>
          <span className="font-mono">{nextRunSummary}</span>
        </span>
      )}
      <T3GitBadges
        branch={child.branch}
        headSha={child.headSha}
        diffStat={child.diffStat}
        pullRequestUrls={child.pullRequestUrls}
      />
    </div>
  );
}

function ChildWaitingRow({ child }: { readonly child: UmbrellaChildItem }) {
  if (child.isRunning || isChildFinished(child)) return null;
  if (child.waitingReason === undefined && !child.inReadyBatch) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-2xs">
      {child.waitingReason ? (
        <>
          <span className="rounded border border-rule-strong bg-paper-2 px-1.5 py-0.5 font-semibold text-ink-2">
            {SKIP_REASON_LABELS[child.waitingReason.reason]}
          </span>
          <span className="text-ink-3">{child.waitingReason.detail}</span>
        </>
      ) : (
        <span className="inline-flex items-center gap-1 text-ok">
          <Check size={11} aria-hidden="true" />
          <span>Ready in next batch</span>
        </span>
      )}
    </div>
  );
}

interface UmbrellaChildRowProps {
  readonly child: UmbrellaChildItem;
  readonly locationHref: string;
  readonly anyActionBusy: boolean;
  readonly isStoppingThis: boolean;
  readonly onStopChild: (childTaskId: string) => void;
}

export function UmbrellaChildRow({
  child,
  locationHref,
  anyActionBusy,
  isStoppingThis,
  onStopChild,
}: UmbrellaChildRowProps) {
  const stateBadge = describeChildState(child);
  const safeLink = cleanT3Link(child.link);
  const childRef = child.code ?? child.taskId;

  return (
    <li
      data-testid={`umbrella-child-row-${childRef}`}
      className="flex flex-col gap-1.5 rounded-md border border-rule bg-paper p-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <Link
            href={taskHref(childRef, locationHref)}
            className="inline-flex min-w-0 items-center gap-1.5 text-xs text-ink hover:text-accent-ink focus-visible:outline-focus"
          >
            {child.code && (
              <span className="shrink-0 font-mono text-2xs font-semibold text-ink-2">{child.code}</span>
            )}
            <span className="truncate font-semibold">{child.title}</span>
          </Link>
          <span className={`rounded-pill border px-2 py-0.5 text-2xs font-semibold ${stateBadge.className}`}>
            {stateBadge.label}
          </span>
          <ChildMergeBadge merged={child.merged} mergedSha={child.mergedSha} />
        </div>

        <ChildRowActions
          child={child}
          childRef={childRef}
          safeLink={safeLink}
          anyActionBusy={anyActionBusy}
          isStoppingThis={isStoppingThis}
          onStopChild={onStopChild}
        />
      </div>

      <ChildMetadataRow child={child} />
      <ChildWaitingRow child={child} />
    </li>
  );
}

interface ChildRowActionsProps {
  readonly child: UmbrellaChildItem;
  readonly childRef: string;
  readonly safeLink: string | undefined;
  readonly anyActionBusy: boolean;
  readonly isStoppingThis: boolean;
  readonly onStopChild: (childTaskId: string) => void;
}

function ChildRowActions({
  child,
  childRef,
  safeLink,
  anyActionBusy,
  isStoppingThis,
  onStopChild,
}: ChildRowActionsProps) {
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {safeLink && (
        <a
          href={safeLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2 hover:text-ink focus-visible:outline-focus"
        >
          <span>T3</span>
          <ExternalLink size={10} aria-hidden="true" />
        </a>
      )}
      {child.isRunning && (
        <button
          type="button"
          disabled={anyActionBusy}
          aria-label={`Stop ${childRef}`}
          onClick={() => {
            onStopChild(child.taskId);
          }}
          className="inline-flex items-center gap-1 rounded border border-danger/30 bg-danger-soft px-2 py-0.5 text-2xs font-semibold text-danger transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus"
        >
          <Square size={10} aria-hidden="true" />
          <span>{isStoppingThis ? "Stopping…" : "Stop"}</span>
        </button>
      )}
    </div>
  );
}
