import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

export interface RailSectionToggleProps {
  readonly expanded: boolean;
  /** ID of the element this toggle shows or hides, referenced by `aria-controls`. */
  readonly controlsId: string;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}

/**
 * Disclosure button for a collapsible section in the task detail side rail and T3 section.
 * Collapsed sections are hidden through the `hidden` attribute on the element named by `controlsId`.
 */
export function RailSectionToggle({ expanded, controlsId, onToggle, children }: RailSectionToggleProps) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={controlsId}
      onClick={onToggle}
      className="inline-flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-3 transition-colors hover:text-ink focus-visible:outline-focus"
    >
      {expanded ? (
        <ChevronDown size={12} aria-hidden="true" className="shrink-0" />
      ) : (
        <ChevronRight size={12} aria-hidden="true" className="shrink-0" />
      )}
      {children}
    </button>
  );
}
