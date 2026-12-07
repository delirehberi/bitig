import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { AgentRun, RunNotificationLevel } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { RunNotificationLevelToggle } from "../RunNotificationLevelToggle";
import { formatRunElapsed } from "../t3-run-usage";
import { MilestoneRow } from "./MilestoneRow";
import type { RunGroup } from "./run-groups";

interface RunGroupItemProps {
  readonly group: RunGroup;
  readonly defaultOpen: boolean;
  /** The task's current run, so a milestone can offer the answer it waits on. */
  readonly run?: AgentRun | null | undefined;
  readonly notificationLevel?: RunNotificationLevel | undefined;
  readonly projectNotificationLevel?: RunNotificationLevel | undefined;
  /** When provided, renders a compact notification level quick toggle in the run header (#BIT-290). */
  readonly onNotificationLevelChange?: ((level: RunNotificationLevel | null) => unknown) | undefined;
}

function formatRunGroupHeader(group: RunGroup): string {
  return [
    "Run",
    ...(group.model ? [group.model] : []),
    formatRunElapsed(group.durationMs),
    ...(group.endedAt === undefined ? ["in progress"] : []),
  ].join(" · ");
}

/** A run's milestones under one collapsible "Run" header with its model and duration. */
export function RunGroupItem({
  group,
  defaultOpen,
  run,
  notificationLevel,
  projectNotificationLevel,
  onNotificationLevelChange,
}: RunGroupItemProps) {
  const [open, setOpen] = useState(defaultOpen);
  const Chevron = open ? ChevronDown : ChevronRight;
  const header = formatRunGroupHeader(group);

  return (
    <section data-testid="run-group" className="ml-9 min-w-0 text-2xs text-ink-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen((value) => !value);
          }}
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-left focus-visible:outline-focus"
        >
          <Chevron size={12} aria-hidden="true" className="shrink-0" />
          <strong className="truncate font-semibold text-ink-2">{header}</strong>
          <span aria-hidden="true">·</span>
          <time className="shrink-0" dateTime={group.startedAt} title={formatFullTimestamp(group.startedAt)}>
            {formatTimeAgo(group.startedAt)}
          </time>
        </button>
        {onNotificationLevelChange && (
          <RunNotificationLevelToggle
            placement="run-header"
            size="xs"
            value={notificationLevel}
            projectDefault={projectNotificationLevel}
            onChange={onNotificationLevelChange}
          />
        )}
      </div>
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
