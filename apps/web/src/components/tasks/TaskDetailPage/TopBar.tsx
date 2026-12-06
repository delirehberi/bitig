import { useState } from "react";
import { Check, ChevronLeft, Link2 } from "lucide-react";
import type { Project, Task } from "@bitig/core";
import { taskRef } from "../../../domain/task-ref";
import { Link } from "../../../routing/Link";
import { hrefFor, taskPageHref } from "../../../routing/router";

const COPIED_FEEDBACK_MS = 1500;

function useCopyLink(task: Task, projects: Project[]) {
  const [copied, setCopied] = useState(false);

  function handleCopyLink() {
    const shareUrl = new URL(taskPageHref( taskRef(task, projects) ), window.location.origin).href;
    void navigator.clipboard.writeText(shareUrl).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => {
      setCopied(false);
    }, COPIED_FEEDBACK_MS);
  }

  return { copied, handleCopyLink };
}

export function TopBar({
  task,
  projects,
  project,
  code,
}: {
  readonly task: Task;
  readonly projects: Project[];
  readonly project: Project | undefined;
  readonly code: string;
}) {
  const { copied, handleCopyLink } = useCopyLink(task, projects);
  return (
    <div className="flex flex-wrap items-center gap-2.5 border-b border-rule pb-3">
      <Link
        href={hrefFor({ name: "tasks" })}
        aria-label="Back to Tasks"
        className="inline-flex items-center gap-1 text-xs font-medium text-ink-3 transition-colors hover:text-ink focus-visible:outline-focus"
      >
        <ChevronLeft size={14} aria-hidden="true" />
        <span>Tasks</span>
      </Link>
      <span className="min-w-0 truncate text-xs text-ink-3">
        {project && (
          <>
            <Link
              href={hrefFor({ name: "tasks", projectId: project.id })}
              className="font-medium text-ink-2 transition-colors hover:text-ink focus-visible:outline-focus"
            >
              {project.name}
            </Link>
            {" / "}
          </>
        )}
        <strong className="font-mono font-semibold text-ink">{code}</strong>
      </span>

      <span className="flex-1" />

      <button
        type="button"
        onClick={handleCopyLink}
        aria-label="Copy link"
        title={copied ? "Copied!" : "Copy link"}
        className="inline-flex size-7 items-center justify-center rounded-md border border-rule bg-paper text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
      >
        {copied ? <Check size={13} aria-hidden="true" /> : <Link2 size={13} aria-hidden="true" />}
      </button>
    </div>
  );
}
