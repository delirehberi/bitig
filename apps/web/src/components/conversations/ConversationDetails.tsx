import { ExternalLink } from "lucide-react";
import type { Project, ProjectT3Thread, Task } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { taskPageHref } from "../../routing/router";
import type { ConversationLinkedTask } from "./conversation-model";
import { ConversationTaskList } from "./ConversationTaskList";

const SECTION_HEADING_CLASSES = "m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3";

export interface ConversationDetailsProps {
  readonly project: Project | undefined;
  readonly thread?: ProjectT3Thread | undefined;
  readonly link: string | undefined;
  readonly linkedTasks?: readonly ConversationLinkedTask[] | undefined;
  /** Tasks the agent drafted here; omitted before the conversation exists (#BIT-275). */
  readonly drafted?: { readonly tasks: readonly Task[]; readonly projects: readonly Project[] } | undefined;
}

function workspaceLabel(thread: ProjectT3Thread): string {
  return thread.workspaceStrategy === "worktree" ? "Isolated git worktree" : "Project root";
}

function ProjectSection({ project }: { readonly project: Project | undefined }) {
  return (
    <section aria-labelledby="conversation-details-project" className="flex flex-col gap-1.5">
      <h3 id="conversation-details-project" className={SECTION_HEADING_CLASSES}>
        Project
      </h3>
      {project ? (
        <>
          <p className="m-0 font-semibold text-ink">{project.name}</p>
          {project.key && <p className="m-0 font-mono text-xs text-ink-3">{project.key}</p>}
          {project.description && <p className="m-0 text-xs text-ink-3">{project.description}</p>}
        </>
      ) : (
        <p className="m-0 text-xs text-ink-3">
          No project yet. Draft one from this conversation when the idea is ready.
        </p>
      )}
    </section>
  );
}

function ThreadSetupSection({ thread }: { readonly thread: ProjectT3Thread }) {
  return (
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
  );
}

function LinkedTasksSection({ linkedTasks }: { readonly linkedTasks: readonly ConversationLinkedTask[] }) {
  return (
    <section aria-labelledby="conversation-details-tasks" className="flex flex-col gap-1.5">
      <h3 id="conversation-details-tasks" className={SECTION_HEADING_CLASSES}>
        Linked tasks
      </h3>
      {linkedTasks.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No tasks are linked to this conversation yet.</p>
      ) : (
        <ul aria-label="Linked tasks" className="m-0 flex list-none flex-col gap-1.5 p-0 text-xs">
          {linkedTasks.map((item) => {
            const closed = item.status === "done" || item.status === "archived";
            return (
              <li key={item.code}>
                <Link
                  href={taskPageHref(item.code)}
                  className={`inline-flex max-w-full items-baseline gap-1.5 text-ink hover:text-accent-ink hover:underline focus-visible:outline-focus ${
                    closed ? "line-through text-ink-3" : ""
                  }`}
                >
                  <span className="shrink-0 font-mono font-semibold text-accent-ink">{item.code}</span>
                  {item.title && <span className="min-w-0 truncate">{item.title}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * Details of the open conversation: the project, the thread's setup, linked tasks, and a link to T3.
 * It sits in the desktop side rail and in the phone's details sheet (#BIT-272, #BIT-274).
 */
export function ConversationDetails({ project, thread, link, linkedTasks = [], drafted }: ConversationDetailsProps) {
  return (
    <div className="flex flex-col gap-5 text-sm text-ink-2">
      <ProjectSection project={project} />
      {thread && <ThreadSetupSection thread={thread} />}
      {drafted && (
        <section aria-labelledby="conversation-details-drafted" className="flex flex-col gap-1.5">
          <h3 id="conversation-details-drafted" className={SECTION_HEADING_CLASSES}>
            Tasks from this conversation
          </h3>
          <ConversationTaskList tasks={drafted.tasks} projects={drafted.projects} />
        </section>
      )}
      <LinkedTasksSection linkedTasks={linkedTasks} />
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
