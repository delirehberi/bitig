import { useState } from "react";
import type { Task } from "@bitig/core";
import { useLocationHref } from "../../routing/router";
import type { AttentionItem } from "./dashboard-model";
import { NEEDS_YOU_VISIBLE_LIMIT } from "./NeedsYou";
import { NeedsYouRow } from "./NeedsYouRow";

interface BacklogApprovalsProps {
  readonly items: readonly AttentionItem[];
  readonly now: Date;
  readonly onApproveTask?: ((task: Task) => void) | undefined;
}

export function BacklogApprovals({ items, now, onApproveTask }: BacklogApprovalsProps) {
  const locationHref = useLocationHref();
  const [showAll, setShowAll] = useState(false);
  if (items.length === 0) return null;
  const visible = showAll ? items : items.slice(0, NEEDS_YOU_VISIBLE_LIMIT);
  const hiddenCount = items.length - visible.length;

  return (
    <section
      aria-labelledby="backlog-approvals-heading"
      className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <header className="flex items-center gap-2">
        <h2 id="backlog-approvals-heading" className="m-0 font-display text-lg font-semibold text-ink">
          Backlog approvals
        </h2>
        <span className="rounded-pill bg-paper-3 px-2 py-0.5 font-mono text-xs font-semibold text-ink-2">
          {items.length}
        </span>
      </header>
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Backlog approvals">
        {visible.map((item) => (
          <NeedsYouRow key={item.key} item={item} now={now} locationHref={locationHref} onApproveTask={onApproveTask} />
        ))}
      </ul>
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => {
            setShowAll(true);
          }}
          className="self-start text-sm font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
        >
          Show {String(hiddenCount)} more
        </button>
      )}
    </section>
  );
}
