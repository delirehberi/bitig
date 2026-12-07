import { MessageSquarePlus, MessagesSquare } from "lucide-react";
import type { Project, ProjectT3Thread } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import {
  RECENT_CONVERSATIONS_LIMIT,
  isConversationUnread,
  newConversationHref,
  projectRouteKey,
  readConversationSeen,
  recentConversationRows,
} from "../conversations/conversation-model";
import { useConversationThreads } from "../conversations/useConversationThreads";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../tasks/t3-run-state";

export interface DashboardConversationsProps {
  /** False outside Cloudflare mode, where there is no worker to run conversations with. */
  readonly enabled: boolean;
  /** Active (non-archived) projects shown on the dashboard. */
  readonly projects: readonly Project[];
  /** Known T3 connection (tests); checked via useConversationThreads otherwise. */
  readonly t3Connected?: boolean | undefined;
  /** Conversations supplied by the caller (tests); loaded from the Worker otherwise. */
  readonly threads?: readonly ProjectT3Thread[] | undefined;
  readonly now?: Date | undefined;
}

interface RecentConversationItemProps {
  readonly thread: ProjectT3Thread;
  readonly project: Project;
  readonly isUnread: boolean;
  readonly now?: Date | undefined;
}

function RecentConversationItem({ thread, project, isUnread, now }: RecentConversationItemProps) {
  return (
    <li>
      <Link
        href={hrefFor({
          name: "project_conversations",
          projectKey: projectRouteKey(project),
          threadId: thread.id,
        })}
        className="flex flex-col gap-1 px-3 py-2.5 transition-colors hover:bg-paper-3 focus-visible:outline-focus"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {isUnread && (
            <span role="img" aria-label="Unread" className="inline-block size-1.5 shrink-0 rounded-full bg-accent" />
          )}
          <span className={`truncate text-xs text-ink ${isUnread ? "font-bold" : "font-semibold"}`}>
            {thread.title}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-3">
          <span className="rounded-xs border border-rule bg-paper px-1.5 py-0.5 font-mono text-ink-2">
            {project.key ?? project.name}
          </span>
          {thread.mode === "planning" && (
            <span className="rounded-xs border border-rule bg-paper px-1.5 py-0.5 text-ink-2">Planning</span>
          )}
          <span
            className={`inline-flex items-center rounded-pill border px-1.5 py-0.5 font-semibold ${STATE_BADGE_CLASSES[thread.state]}`}
          >
            {STATE_LABELS[thread.state]}
          </span>
          <time dateTime={thread.updatedAt} title={formatFullTimestamp(thread.updatedAt)}>
            {formatTimeAgo(thread.updatedAt, now)}
          </time>
        </span>
      </Link>
    </li>
  );
}

function RecentConversationsList({
  recent,
  seen,
  now,
}: {
  readonly recent: ReturnType<typeof recentConversationRows>;
  readonly seen: ReturnType<typeof readConversationSeen>;
  readonly now?: Date | undefined;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ul
        aria-label="Recent conversations"
        className="m-0 flex list-none flex-col divide-y divide-rule rounded-md border border-rule bg-paper-2 p-0"
      >
        {recent.map(({ thread, project }) => (
          <RecentConversationItem
            key={thread.id}
            thread={thread}
            project={project}
            isUnread={isConversationUnread(thread, seen)}
            now={now}
          />
        ))}
      </ul>
      <div className="flex justify-end">
        <Link
          href={hrefFor({ name: "conversations" })}
          className="text-xs font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
        >
          All conversations
        </Link>
      </div>
    </div>
  );
}

interface DashboardConversationsBodyProps {
  readonly recent: ReturnType<typeof recentConversationRows>;
  readonly seen: ReturnType<typeof readConversationSeen>;
  readonly isLoading: boolean;
  readonly isDisconnected: boolean;
  readonly now?: Date | undefined;
}

function DashboardConversationsBody(props: DashboardConversationsBodyProps) {
  if (props.recent.length > 0) {
    return <RecentConversationsList recent={props.recent} seen={props.seen} now={props.now} />;
  }
  if (props.isLoading) {
    return <p className="m-0 text-sm text-ink-3">Loading recent conversations…</p>;
  }
  if (props.isDisconnected) {
    return (
      <p className="m-0 text-sm text-ink-2">
        Plan projects and draft tasks with agents once a T3 host is connected.{" "}
        <Link href={hrefFor({ name: "settings" })} className="font-semibold text-accent-ink hover:underline">
          Open Settings
        </Link>
      </p>
    );
  }
  return (
    <p className="m-0 text-sm text-ink-2">
      No recent conversations yet. Start one to plan a milestone, scope a feature, or draft tasks.
    </p>
  );
}

/**
 * Homepage conversations card (#BIT-274): sits next to Start work with a one-click
 * "Start a conversation" action and the 3 most recently active conversations.
 */
export function DashboardConversations({
  enabled,
  projects,
  t3Connected,
  threads,
  now,
}: DashboardConversationsProps) {
  const shouldLoad = enabled && threads === undefined && t3Connected !== false;
  const loaded = useConversationThreads(projects, shouldLoad);

  if (!enabled) return null;

  const recent = recentConversationRows(threads ?? loaded.threads, projects, RECENT_CONVERSATIONS_LIMIT);
  const seen = readConversationSeen();
  const unmountedDisconnected = !loaded.isLoading && loaded.loadError === null && !loaded.isConnected;
  const isDisconnected = t3Connected === false || (threads === undefined && unmountedDisconnected);

  return (
    <section
      aria-labelledby="dashboard-conversations-heading"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-4 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessagesSquare size={18} className="text-ink-3" aria-hidden="true" />
          <h2 id="dashboard-conversations-heading" className="m-0 font-display text-lg font-semibold text-ink">
            Conversations
          </h2>
        </div>

        <Link
          href={newConversationHref()}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink focus-visible:outline-focus"
        >
          <MessageSquarePlus size={13} aria-hidden="true" />
          Start a conversation
        </Link>
      </div>

      <DashboardConversationsBody
        recent={recent}
        seen={seen}
        isLoading={shouldLoad && loaded.isLoading}
        isDisconnected={isDisconnected}
        now={now}
      />
    </section>
  );
}
