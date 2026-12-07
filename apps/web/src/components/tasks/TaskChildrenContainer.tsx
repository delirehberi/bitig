import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import type { Task } from "@bitig/core";

export function ChildrenContainer({
  variant,
  headingLabel,
  approveAllButton,
  list,
}: {
  readonly variant: "modal" | "rail";
  readonly headingLabel: string;
  readonly approveAllButton: ReactNode;
  readonly list: ReactNode;
}) {
  if (variant === "rail") {
    return (
      <div>
        <dt className="mb-1.5 flex items-center justify-between gap-2 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          <span>{headingLabel}</span>
          {approveAllButton}
        </dt>
        <dd className="m-0">{list}</dd>
      </div>
    );
  }
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h4 className="m-0 text-xs font-semibold text-ink-2">{headingLabel}</h4>
        {approveAllButton}
      </div>
      {list}
    </div>
  );
}

export function ApproveAllButton({
  pendingChildren,
  onApprove,
}: {
  readonly pendingChildren: readonly Task[];
  readonly onApprove: (task: Task) => void;
}) {
  return (
    <button
      type="button"
      data-testid="approve-all-children"
      onClick={() => {
        for (const pending of pendingChildren) onApprove(pending);
      }}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-ok/30 bg-ok-soft px-2 py-0.5 text-2xs font-semibold normal-case tracking-normal text-ok transition-colors hover:bg-paper-2 focus-visible:outline-focus"
    >
      <ShieldCheck size={11} aria-hidden="true" />
      Approve all
    </button>
  );
}
