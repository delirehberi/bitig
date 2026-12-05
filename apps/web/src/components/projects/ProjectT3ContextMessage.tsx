import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Markdown } from "../Markdown";

export interface ProjectT3ContextMessageProps {
  readonly context: string;
  readonly defaultOpen?: boolean | undefined;
}

/**
 * Renders the auto-injected project planning context block at the top of a conversation (#BIT-271),
 * collapsed by default so the thread stays compact while making what the agent was told visible.
 */
export function ProjectT3ContextMessage({
  context,
  defaultOpen = false,
}: ProjectT3ContextMessageProps) {
  const [open, setOpen] = useState(defaultOpen);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <li
      data-testid="project-t3-context-message"
      className="flex flex-col gap-1.5 rounded-md border border-dashed border-rule bg-paper px-2.5 py-2 text-ink"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((prev) => !prev);
        }}
        className="flex w-full items-center justify-between gap-2 text-left text-2xs text-ink-3 focus-visible:outline-focus"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold text-ink-2">
          <Chevron size={12} aria-hidden="true" className="shrink-0 text-ink-3" />
          Context
        </span>
        <span className="text-2xs text-ink-3">
          {open ? "Hide injected project context" : "Injected project context"}
        </span>
      </button>
      {open && (
        <div
          data-testid="project-t3-context-content"
          className="border-t border-rule pt-2"
        >
          <Markdown content={context} className="text-xs text-ink" />
        </div>
      )}
    </li>
  );
}
