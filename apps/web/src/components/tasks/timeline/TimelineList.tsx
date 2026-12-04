import { useMemo } from "react";
import { Check, Hand, Trash2 } from "lucide-react";
import type { AgentRun, RunNotificationLevel, StorageProvider, Task } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { Markdown } from "../../Markdown";
import { RunNotificationLevelToggle } from "../RunNotificationLevelToggle";
import type { TimelineItem } from "./items";
import { initialsFor } from "./labels";
import { RunGroupItem } from "./RunGroupItem";

export function TimelineList({
  items,
  task,
  storage,
  agentName,
  isWaitingForHuman,
  onDeleteComment,
  run,
  projectNotificationLevel,
  onNotificationLevelChange,
}: {
  readonly items: readonly TimelineItem[];
  readonly task: Task;
  readonly storage?: StorageProvider | undefined;
  readonly agentName: string;
  readonly isWaitingForHuman: boolean;
  readonly onDeleteComment?: ((id: string) => void) | undefined;
  /** The task's current run, for answering the approval it waits on. */
  readonly run?: AgentRun | null | undefined;
  readonly projectNotificationLevel?: RunNotificationLevel | undefined;
  readonly onNotificationLevelChange?: ((level: RunNotificationLevel | null) => unknown) | undefined;
}) {
  // Highlight the latest agent comment when the task/run is waiting on a person (items are newest first).
  const waitingCommentId = useMemo(() => {
    if (!isWaitingForHuman) return undefined;
    for (const item of items) {
      if (item.kind === "comment" && item.comment.authorType === "agent") {
        return item.comment.id;
      }
    }
    return undefined;
  }, [items, isWaitingForHuman]);

  // Attach the run-header notification toggle once on the newest run group (or on the run_started
  // row if a run has no milestones yet) so historical runs never duplicate controls.
  const latestRunGroupIndex = items.findIndex((item) => item.kind === "run");
  const fallbackRunEventIndex =
    latestRunGroupIndex === -1
      ? items.findIndex((item) => item.kind === "event" && item.eventType === "run_started")
      : -1;

  return (
    <>
      {items.map((item, index) => {
        if (item.kind === "run") {
          const showRunToggle = index === latestRunGroupIndex && onNotificationLevelChange !== undefined;
          return (
            <RunGroupItem
              key={item.id}
              group={item.group}
              defaultOpen={item.defaultOpen}
              run={run}
              notificationLevel={task.runNotificationLevel}
              projectNotificationLevel={projectNotificationLevel}
              onNotificationLevelChange={showRunToggle ? onNotificationLevelChange : undefined}
            />
          );
        }
        if (item.kind === "event") {
          const showRunEventToggle = index === fallbackRunEventIndex && onNotificationLevelChange !== undefined;
          return (
            <div
              key={item.id}
              data-testid="thread-event"
              className="ml-9 flex flex-wrap items-center gap-1.5 text-2xs text-ink-3"
            >
              {item.eventType === "checkpoint" ? (
                <Check size={12} aria-hidden="true" className="shrink-0 text-ok" />
              ) : item.eventType === "needs_human_set" ? (
                <Hand size={12} aria-hidden="true" className="shrink-0 text-accent-ink" />
              ) : (
                <span className="size-1.5 shrink-0 rounded-full bg-ink-3" aria-hidden="true" />
              )}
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
              {showRunEventToggle && (
                <span className="ml-auto">
                  <RunNotificationLevelToggle
                    placement="run-header"
                    size="xs"
                    value={task.runNotificationLevel}
                    projectDefault={projectNotificationLevel}
                    onChange={onNotificationLevelChange}
                  />
                </span>
              )}
            </div>
          );
        }

        const { comment } = item;
        const isAgent = comment.authorType === "agent";
        const name = comment.author ?? (isAgent ? agentName : "You");
        const isWaitingQuestion = comment.id === waitingCommentId;

        return (
          <article
            key={item.id}
            data-testid={isWaitingQuestion ? "highlighted-agent-question" : "thread-comment"}
            className="grid grid-cols-[28px_minmax(0,1fr)] gap-2.5"
          >
            <div
              aria-hidden="true"
              className={`grid size-7 place-items-center rounded-md text-2xs font-bold ${
                isAgent
                  ? "bg-accent-soft text-accent-ink"
                  : "border border-rule bg-paper-2 text-ink-2"
              }`}
            >
              {initialsFor(name)}
            </div>
            <div className="min-w-0">
              <div className="mb-1 flex flex-wrap items-baseline gap-2 text-2xs text-ink-3">
                <strong className="text-xs font-semibold text-ink">{name}</strong>
                {isWaitingQuestion ? (
                  <span className="rounded bg-accent-soft px-1.5 py-0.5 text-2xs font-semibold text-accent-ink">
                    Needs you
                  </span>
                ) : isAgent ? (
                  <span className="rounded bg-paper-2 px-1.5 py-0.5 text-2xs font-medium text-ink-3">
                    Agent
                  </span>
                ) : null}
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
              <div
                className={
                  isWaitingQuestion
                    ? "rounded-r-md border-l-2 border-accent bg-accent-soft/50 px-3 py-2"
                    : ""
                }
              >
                <Markdown content={comment.body} storage={storage} className="text-sm text-ink" />
                {isWaitingQuestion &&
                  task.needsHuman !== undefined &&
                  !comment.body.includes(task.needsHuman) && (
                    <p className="m-0 mt-1.5 text-xs font-semibold text-accent-ink">
                      Needs you: {task.needsHuman}
                    </p>
                  )}
              </div>
            </div>
          </article>
        );
      })}

      {/* When needsHuman is set without an agent comment yet, highlight the question directly */}
      {isWaitingForHuman && waitingCommentId === undefined && task.needsHuman !== undefined && (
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
              {task.needsHuman}
            </div>
          </div>
        </article>
      )}
    </>
  );
}
