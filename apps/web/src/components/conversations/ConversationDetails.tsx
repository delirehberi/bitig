import { ExternalLink } from "lucide-react";
import type { Project, ProjectT3Thread } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";

const SECTION_HEADING_CLASSES = "m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3";

export interface ConversationDetailsProps {
  readonly project: Project;
  readonly thread: ProjectT3Thread;
  readonly link: string | undefined;
}

function workspaceLabel(thread: ProjectT3Thread): string {
  return thread.workspaceStrategy === "worktree" ? "Isolated git worktree" : "Project root";
}

/**
 * Details of the open conversation: the project, the thread's setup, and a link to the thread in T3.
 * It sits in the desktop side rail and in the phone's details sheet (#BIT-272).
 */
export function ConversationDetails({ project, thread, link }: ConversationDetailsProps) {
  return (
    <div className="flex flex-col gap-5 text-sm text-ink-2">
      <section aria-labelledby="conversation-details-project" className="flex flex-col gap-1.5">
        <h3 id="conversation-details-project" className={SECTION_HEADING_CLASSES}>
          Project
        </h3>
        <p className="m-0 font-semibold text-ink">{project.name}</p>
        {project.key && <p className="m-0 font-mono text-xs text-ink-3">{project.key}</p>}
        {project.description && <p className="m-0 text-xs text-ink-3">{project.description}</p>}
      </section>

      <section aria-labelledby="conversation-details-thread" className="flex flex-col gap-1.5">
        <h3 id="conversation-details-thread" className={SECTION_HEADING_CLASSES}>
          Conversation
        </h3>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-ink-3">Mode</dt>
          <dd className="m-0 text-ink">{thread.mode === "planning" ? "Planning" : "Work"}</dd>
          <dt className="text-ink-3">Model</dt>
          <dd className="m-0 break-all text-ink">{thread.model ?? "Default model"}</dd>
          <dt className="text-ink-3">Workspace</dt>
          <dd className="m-0 text-ink">{workspaceLabel(thread)}</dd>
          <dt className="text-ink-3">Started</dt>
          <dd className="m-0 text-ink">
            <time dateTime={thread.startedAt} title={formatFullTimestamp(thread.startedAt)}>
              {formatTimeAgo(thread.startedAt)}
            </time>
          </dd>
        </dl>
      </section>

      <section aria-labelledby="conversation-details-tasks" className="flex flex-col gap-1.5">
        <h3 id="conversation-details-tasks" className={SECTION_HEADING_CLASSES}>
          Linked tasks
        </h3>
        <p className="m-0 text-xs text-ink-3">No tasks are linked to this conversation yet.</p>
      </section>

      {link && (
        <a
          href={link}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-fit items-center gap-1.5 rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs font-medium text-accent-ink hover:bg-paper-3"
        >
          Open in T3
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
