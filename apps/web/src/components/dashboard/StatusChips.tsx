import { isOpenWorkQueueState } from "@bitig/core";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import type { WorkQueueView } from "../../services/work-queue";
import type { NeedsYouCounts } from "./dashboard-model";

interface StatusChipsProps {
  /** Counts from `countNeedsYou`: the waiting groups, the approvals and the stalled tasks. */
  readonly needsYou: NeedsYouCounts;
  /** Agent threads working right now, from `workingSessions`. */
  readonly working: number;
  /** Every queue of the workspace; the Queued chip counts the entries of the open ones still to start. */
  readonly queues: readonly WorkQueueView[];
}

interface StatusChip {
  readonly key: string;
  readonly label: string;
  readonly count: number;
  /** A `#section` anchor on the Overview, or a route path for a filtered page. */
  readonly href: string;
  readonly highlight: boolean;
}

/** Section headings on the Overview that the chips scroll to. */
const WAITING_SECTION_HREF = "#needs-you-waiting-heading";
const APPROVAL_SECTION_HREF = "#needs-you-approval-heading";
const WORKING_SECTION_HREF = "#working-now-heading";
const STALLED_SECTION_HREF = "#stalled-heading";

const CHIP_BASE_CLASS =
  "inline-flex items-center gap-2 rounded-pill border px-3 py-1 text-sm font-semibold transition-colors focus-visible:outline-focus";
const CHIP_CLASS = `${CHIP_BASE_CLASS} border-rule bg-paper text-ink-2 hover:bg-paper-3 hover:text-ink`;
const CHIP_HIGHLIGHT_CLASS = `${CHIP_BASE_CLASS} border-accent/40 bg-accent-soft text-accent-ink hover:bg-accent-soft/80`;

/** Queue entries still to start (`waiting` or `ready`) across the queues that are still open. */
function countQueuedEntries(queues: readonly WorkQueueView[]): number {
  let queued = 0;
  for (const queue of queues) {
    if (!isOpenWorkQueueState(queue.state)) continue;
    for (const entry of queue.entries) {
      if (entry.state === "waiting" || entry.state === "ready") queued += 1;
    }
  }
  return queued;
}

/** Count chips above the Overview groups. Needs you is highlighted while anything waits on the person. */
export function StatusChips({ needsYou, working, queues }: StatusChipsProps) {
  const queued = countQueuedEntries(queues);
  const chips: readonly StatusChip[] = [
    {
      key: "needs-you",
      label: "Needs you",
      count: needsYou.waitingOnYou,
      href: WAITING_SECTION_HREF,
      highlight: needsYou.waitingOnYou > 0,
    },
    {
      key: "approval",
      label: "Approval",
      count: needsYou.awaitingApproval,
      href: APPROVAL_SECTION_HREF,
      highlight: false,
    },
    { key: "working", label: "Working", count: working, href: WORKING_SECTION_HREF, highlight: false },
    { key: "queued", label: "Queued", count: queued, href: hrefFor({ name: "queue" }), highlight: false },
    { key: "stalled", label: "Stalled", count: needsYou.stalled, href: STALLED_SECTION_HREF, highlight: false },
  ];

  return (
    <nav aria-label="Status" className="flex flex-wrap items-center gap-2">
      {chips.map((chip) => {
        const body = (
          <>
            {chip.label}
            <span className="font-mono text-xs">{chip.count}</span>
          </>
        );
        const attributes = {
          className: chip.highlight ? CHIP_HIGHLIGHT_CLASS : CHIP_CLASS,
          "data-highlight": chip.highlight ? "true" : undefined,
        };
        if (chip.href.startsWith("#")) {
          return (
            <a key={chip.key} href={chip.href} {...attributes}>
              {body}
            </a>
          );
        }
        return (
          <Link key={chip.key} href={chip.href} {...attributes}>
            {body}
          </Link>
        );
      })}
    </nav>
  );
}
