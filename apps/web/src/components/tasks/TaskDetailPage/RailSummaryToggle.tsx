import { ChevronDown, ChevronRight } from "lucide-react";
import type { AgentRun, ChecklistProgress, Project } from "@bitig/core";
import { STATE_LABELS } from "../t3-run-state";

/** The "Details" strip that opens the side rail on narrow screens. */
export function RailSummaryToggle({
  open,
  onToggle,
  project,
  subtasks,
  activeRun,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly project: Project | undefined;
  readonly subtasks: ChecklistProgress;
  readonly activeRun: AgentRun | null;
}) {
  return (
    <button
      type="button"
      data-testid="mobile-details-toggle"
      aria-expanded={open}
      onClick={onToggle}
      className="flex w-full items-center justify-between gap-2 py-2.5 text-left text-xs font-semibold text-ink-2 md:hidden"
    >
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span>Details</span>
        {project && <span className="text-ink-3">· {project.name}</span>}
        {subtasks.total > 0 && (
          <span className="font-mono text-2xs text-ink-3">
            · {subtasks.done}/{subtasks.total} subtasks
          </span>
        )}
        {activeRun && (
          <span className="rounded-pill bg-accent-soft px-2 py-0.5 text-2xs text-accent-ink">
            {STATE_LABELS[activeRun.state]}
          </span>
        )}
      </span>
      {open ? (
        <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-ink-3" />
      ) : (
        <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-ink-3" />
      )}
    </button>
  );
}
