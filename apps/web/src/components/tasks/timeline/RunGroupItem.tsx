import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { AgentRun } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { formatRunElapsed } from "../t3-run-usage";
import { MilestoneRow } from "./MilestoneRow";
import type { RunGroup } from "./run-groups";

/** A run's milestones under one collapsible "Run" header with its model and duration. */
export function RunGroupItem({
  group,
  defaultOpen,
  run,
}: {
  readonly group: RunGroup;
  readonly defaultOpen: boolean;
  /** The task's current run, so a milestone can offer the answer it waits on. */
  readonly run?: AgentRun | null | undefined;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const Chevron = open ? ChevronDown : ChevronRight;
  const header = [
    "Run",
    ...(group.model ? [group.model] : []),
    formatRunElapsed(group.durationMs),
    ...(group.endedAt === undefined ? ["in progress"] : []),
  ].join(" · ");

  return (
    <section data-testid="run-group" className="ml-9 min-w-0 text-2xs text-ink-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className="inline-flex max-w-full items-center gap-1.5 text-left focus-visible:outline-focus"
      >
        <Chevron size={12} aria-hidden="true" className="shrink-0" />
        <strong className="truncate font-semibold text-ink-2">{header}</strong>
        <span aria-hidden="true">·</span>
        <time className="shrink-0" dateTime={group.startedAt} title={formatFullTimestamp(group.startedAt)}>
          {formatTimeAgo(group.startedAt)}
        </time>
      </button>
      {open && (
        <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 border-l border-rule pl-3">
          {group.milestones.map((milestone) => (
            <MilestoneRow key={milestone.id} milestone={milestone} run={run} />
          ))}
        </ul>
      )}
    </section>
  );
}
