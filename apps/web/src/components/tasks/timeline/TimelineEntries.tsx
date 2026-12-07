import { Check, Hand, Trash2 } from "lucide-react";
import type { Comment, RunNotificationLevel, StorageProvider, Task } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { Markdown } from "../../Markdown";
import { RunNotificationLevelToggle } from "../RunNotificationLevelToggle";
import type { TimelineItem } from "./items";
import { initialsFor } from "./labels";

type EventTimelineItem = Extract<TimelineItem, { readonly kind: "event" }>;

function EventIcon({ eventType }: { readonly eventType: EventTimelineItem["eventType"] }) {
  if (eventType === "checkpoint") {
    return <Check size={12} aria-hidden="true" className="shrink-0 text-ok" />;
  }
  if (eventType === "needs_human_set") {
    return <Hand size={12} aria-hidden="true" className="shrink-0 text-accent-ink" />;
  }
  return <span className="size-1.5 shrink-0 rounded-full bg-ink-3" aria-hidden="true" />;
}

export interface TimelineEventRowProps {
  readonly item: EventTimelineItem;
  readonly notificationLevel: RunNotificationLevel | undefined;
  readonly projectNotificationLevel: RunNotificationLevel | undefined;
  readonly onNotificationLevelChange: ((level: RunNotificationLevel | null) => unknown) | undefined;
}

export function TimelineEventRow({
  item,
  notificationLevel,
  projectNotificationLevel,
  onNotificationLevelChange,
}: TimelineEventRowProps) {
  return (
    <div
      data-testid="thread-event"
      className="ml-9 flex flex-wrap items-center gap-1.5 text-2xs text-ink-3"
    >
      <EventIcon eventType={item.eventType} />
      {item.actor && <strong className="font-semibold text-ink-2">{item.actor}</strong>}
      <span>{item.text}</span>
      {item.monoDetail && (
        <code className="rounded bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-2">
          {item.monoDetail}
        </code>
      )}
      <span>·</span>
      <time dateTime={item.timestamp} title={formatFullTimestamp(item.timestamp)}>
        {formatTimeAgo(item.timestamp)}
      </time>
      {onNotificationLevelChange && (
        <span className="ml-auto">
          <RunNotificationLevelToggle
            placement="run-header"
            size="xs"
            value={notificationLevel}
            projectDefault={projectNotificationLevel}
            onChange={onNotificationLevelChange}
          />
        </span>
      )}
    </div>
  );
}

function CommentRoleBadge({ isWaitingQuestion, isAgent }: {
  readonly isWaitingQuestion: boolean;
  readonly isAgent: boolean;
}) {
  if (isWaitingQuestion) {
    return (
      <span className="rounded bg-accent-soft px-1.5 py-0.5 text-2xs font-semibold text-accent-ink">
        Needs you
      </span>
    );
  }
  if (isAgent) {
    return (
      <span className="rounded bg-paper-2 px-1.5 py-0.5 text-2xs font-medium text-ink-3">
        Agent
      </span>
    );
  }
  return null;
}

interface CommentHeaderProps {
  readonly comment: Comment;
  readonly name: string;
  readonly isWaitingQuestion: boolean;
  readonly isAgent: boolean;
  readonly onDeleteComment: ((id: string) => void) | undefined;
}

function CommentHeader({ comment, name, isWaitingQuestion, isAgent, onDeleteComment }: CommentHeaderProps) {
  return (
    <div className="mb-1 flex flex-wrap items-baseline gap-2 text-2xs text-ink-3">
      <strong className="text-xs font-semibold text-ink">{name}</strong>
      <CommentRoleBadge isWaitingQuestion={isWaitingQuestion} isAgent={isAgent} />
      <time dateTime={comment.createdAt} title={formatFullTimestamp(comment.createdAt)}>
        {formatTimeAgo(comment.createdAt)}
      </time>
      {onDeleteComment && (
        <button
          type="button"
          onClick={() => {
            onDeleteComment(comment.id);
          }}
          aria-label={`Delete comment by ${name}`}
          className="ml-auto text-ink-3 transition-colors hover:text-danger focus-visible:outline-focus"
        >
          <Trash2 size={12} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function extraNeedsHumanText(
  isWaitingQuestion: boolean,
  needsHuman: string | undefined,
  commentBody: string,
): string | undefined {
  if (!isWaitingQuestion || needsHuman === undefined || commentBody.includes(needsHuman)) {
    return undefined;
  }
  return needsHuman;
}

export interface TimelineCommentArticleProps {
  readonly comment: Comment;
  readonly task: Task;
  readonly storage: StorageProvider | undefined;
  readonly agentName: string;
  readonly isWaitingQuestion: boolean;
  readonly onDeleteComment: ((id: string) => void) | undefined;
}

export function TimelineCommentArticle({
  comment,
  task,
  storage,
  agentName,
  isWaitingQuestion,
  onDeleteComment,
}: TimelineCommentArticleProps) {
  const isAgent = comment.authorType === "agent";
  const name = comment.author ?? (isAgent ? agentName : "You");
  const avatarClass = isAgent
    ? "bg-accent-soft text-accent-ink"
    : "border border-rule bg-paper-2 text-ink-2";
  const bodyWrapClass = isWaitingQuestion
    ? "rounded-r-md border-l-2 border-accent bg-accent-soft/50 px-3 py-2"
    : "";
  const extraNeedsHuman = extraNeedsHumanText(isWaitingQuestion, task.needsHuman, comment.body);

  return (
    <article
      data-testid={isWaitingQuestion ? "highlighted-agent-question" : "thread-comment"}
      className="grid grid-cols-[28px_minmax(0,1fr)] gap-2.5"
    >
      <div aria-hidden="true" className={`grid size-7 place-items-center rounded-md text-2xs font-bold ${avatarClass}`}>
        {initialsFor(name)}
      </div>
      <div className="min-w-0">
        <CommentHeader
          comment={comment}
          name={name}
          isWaitingQuestion={isWaitingQuestion}
          isAgent={isAgent}
          onDeleteComment={onDeleteComment}
        />
        <div className={bodyWrapClass}>
          <Markdown content={comment.body} storage={storage} className="text-sm text-ink" />
          {extraNeedsHuman !== undefined && (
            <p className="m-0 mt-1.5 text-xs font-semibold text-accent-ink">
              Needs you: {extraNeedsHuman}
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

export function StandaloneNeedsHumanArticle({ agentName, prompt }: {
  readonly agentName: string;
  readonly prompt: string;
}) {
  return (
    <article
      data-testid="highlighted-agent-question"
      className="grid grid-cols-[28px_minmax(0,1fr)] gap-2.5"
    >
      <div
        aria-hidden="true"
        className="grid size-7 place-items-center rounded-md bg-accent-soft text-2xs font-bold text-accent-ink"
      >
        {initialsFor(agentName)}
      </div>
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-baseline gap-2 text-2xs text-ink-3">
          <strong className="text-xs font-semibold text-ink">{agentName}</strong>
          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-2xs font-semibold text-accent-ink">
            Needs you
          </span>
        </div>
        <div className="rounded-r-md border-l-2 border-accent bg-accent-soft/50 px-3 py-2 text-sm text-ink">
          {prompt}
        </div>
      </div>
    </article>
  );
}
