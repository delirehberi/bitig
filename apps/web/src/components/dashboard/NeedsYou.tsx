import { Inbox } from "lucide-react";
import { useState } from "react";
import type { Task, WorkStallAction } from "@bitig/core";
import { useLocationHref } from "../../routing/router";
import type { WorkStallView } from "../../services/work-stalls";
import { countNeedsYou, type AttentionItem, type StalledTask } from "./dashboard-model";
import { NeedsYouRow } from "./NeedsYouRow";
import { Stalled } from "./Stalled";

interface NeedsYouProps {
  readonly items: readonly AttentionItem[];
  readonly stalled: readonly StalledTask[];
  readonly workStalls?: readonly WorkStallView[] | undefined;
  readonly busyStallId?: string | null | undefined;
  readonly stallActionError?: string | null | undefined;
  readonly now: Date;
  readonly onArchiveTask?: ((task: Task) => void) | undefined;
  /** Restarts a silent run in place (BIT-393). */
  readonly onRestartRun?: ((taskId: string, runId: string) => Promise<void>) | undefined;
  /** Starts a T3 thread for a stalled task that never had one. */
  readonly onStartT3Thread?: ((task: Task) => Promise<void>) | undefined;
  readonly onStallAction?: ((stallId: string, action: WorkStallAction) => void) | undefined;
}

/** Rows shown per group before "Show more", so a backlog of reviews cannot push the page down. */
export const NEEDS_YOU_VISIBLE_LIMIT = 8;

interface AttentionGroupProps {
  readonly headingId: string;
  readonly title: string;
  readonly count: number;
  readonly items: readonly AttentionItem[];
  readonly now: Date;
  readonly onArchiveTask?: ((task: Task) => void) | undefined;
  readonly onRestartRun?: ((taskId: string, runId: string) => Promise<void>) | undefined;
}

/** One Needs you group of attention rows, with its own "Show more". Renders nothing when empty. */
function AttentionGroup({ headingId, title, count, items, now, onArchiveTask, onRestartRun }: AttentionGroupProps) {
  const locationHref = useLocationHref();
  const [showAll, setShowAll] = useState(false);
  if (items.length === 0) return null;

  const visible = showAll ? items : items.slice(0, NEEDS_YOU_VISIBLE_LIMIT);
  const hiddenCount = items.length - visible.length;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 id={headingId} className="m-0 font-display text-base font-semibold text-ink">
          {title}
        </h3>
        <span className="rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs font-semibold text-ink-2">{count}</span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label={title}>
        {visible.map((item) => (
          <NeedsYouRow
            key={item.key}
            item={item}
            now={now}
            locationHref={locationHref}
            onArchiveTask={onArchiveTask}
            onRestartRun={onRestartRun}
          />
        ))}
      </ul>
      {(hiddenCount > 0 || showAll) && items.length > NEEDS_YOU_VISIBLE_LIMIT && (
        <button
          type="button"
          onClick={() => {
            setShowAll(!showAll);
          }}
          className="self-start text-sm font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
        >
          {showAll ? "Show fewer" : `Show ${String(hiddenCount)} more`}
        </button>
      )}
    </section>
  );
}

function NeedsYouHeading({ total }: { readonly total: number }) {
  return (
    <div className="flex items-center gap-2">
      <Inbox size={18} className="text-accent-ink" aria-hidden="true" />
      <h2 id="needs-you-heading" className="m-0 font-display text-lg font-semibold text-ink">
        Needs you
      </h2>
      <span className="rounded-pill bg-accent-soft px-2 py-0.5 font-mono text-xs font-semibold text-accent-ink">
        {total}
      </span>
    </div>
  );
}

/** Work that currently needs the person's attention; Backlog approvals have their own section. */
export function NeedsYou({
  items,
  stalled,
  workStalls = [],
  busyStallId = null,
  stallActionError = null,
  now,
  onArchiveTask,
  onRestartRun,
  onStartT3Thread,
  onStallAction,
}: NeedsYouProps) {
  const counts = countNeedsYou(items, stalled);
  const total = counts.waitingOnYou + counts.stalled + workStalls.length;
  const waitingItems = items.filter((item) => item.reason !== "awaiting_approval");

  return (
    <section
      aria-labelledby="needs-you-heading"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <NeedsYouHeading total={total} />
      {total === 0 ? (
        <p className="m-0 rounded-md border border-dashed border-rule bg-paper-2 p-4 text-sm text-ink-3">
          Nothing needs you right now.
        </p>
      ) : (
        <>
          <AttentionGroup
            headingId="needs-you-waiting-heading"
            title="Waiting on you"
            count={counts.waitingOnYou}
            items={waitingItems}
            now={now}
            onArchiveTask={onArchiveTask}
            onRestartRun={onRestartRun}
          />
          <Stalled
            stalled={stalled}
            workStalls={workStalls}
            busyStallId={busyStallId}
            stallActionError={stallActionError}
            now={now}
            onStartT3Thread={onStartT3Thread}
            onStallAction={onStallAction}
          />
        </>
      )}
    </section>
  );
}
