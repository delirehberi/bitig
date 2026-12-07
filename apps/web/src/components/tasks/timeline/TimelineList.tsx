import { useMemo } from "react";
import type { AgentRun, RunNotificationLevel, StorageProvider, Task } from "@bitig/core";
import type { TimelineItem } from "./items";
import { RunGroupItem } from "./RunGroupItem";
import {
  StandaloneNeedsHumanArticle,
  TimelineCommentArticle,
  TimelineEventRow,
} from "./TimelineEntries";

interface TimelineListProps {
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
}

function findWaitingCommentId(
  items: readonly TimelineItem[],
  isWaitingForHuman: boolean,
): string | undefined {
  if (!isWaitingForHuman) return undefined;
  for (const item of items) {
    if (item.kind === "comment" && item.comment.authorType === "agent") {
      return item.comment.id;
    }
  }
  return undefined;
}

interface TimelineItemEntryProps {
  readonly item: TimelineItem;
  readonly showNotificationToggle: boolean;
  readonly task: Task;
  readonly storage: StorageProvider | undefined;
  readonly agentName: string;
  readonly waitingCommentId: string | undefined;
  readonly onDeleteComment: ((id: string) => void) | undefined;
  readonly run: AgentRun | null | undefined;
  readonly projectNotificationLevel: RunNotificationLevel | undefined;
  readonly onNotificationLevelChange: ((level: RunNotificationLevel | null) => unknown) | undefined;
}

function TimelineItemEntry({
  item,
  showNotificationToggle,
  task,
  storage,
  agentName,
  waitingCommentId,
  onDeleteComment,
  run,
  projectNotificationLevel,
  onNotificationLevelChange,
}: TimelineItemEntryProps) {
  const toggleHandler = showNotificationToggle ? onNotificationLevelChange : undefined;
  if (item.kind === "run") {
    return (
      <RunGroupItem
        group={item.group}
        defaultOpen={item.defaultOpen}
        run={run}
        notificationLevel={task.runNotificationLevel}
        projectNotificationLevel={projectNotificationLevel}
        onNotificationLevelChange={toggleHandler}
      />
    );
  }
  if (item.kind === "event") {
    return (
      <TimelineEventRow
        item={item}
        notificationLevel={task.runNotificationLevel}
        projectNotificationLevel={projectNotificationLevel}
        onNotificationLevelChange={toggleHandler}
      />
    );
  }
  return (
    <TimelineCommentArticle
      comment={item.comment}
      task={task}
      storage={storage}
      agentName={agentName}
      isWaitingQuestion={item.comment.id === waitingCommentId}
      onDeleteComment={onDeleteComment}
    />
  );
}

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
}: TimelineListProps) {
  // Highlight the latest agent comment when the task/run is waiting on a person (items are newest first).
  const waitingCommentId = useMemo(
    () => findWaitingCommentId(items, isWaitingForHuman),
    [items, isWaitingForHuman],
  );

  // Attach the run-header notification toggle once on the newest run group (or on the run_started
  // row if a run has no milestones yet) so historical runs never duplicate controls.
  const latestRunGroupIndex = items.findIndex((item) => item.kind === "run");
  const toggleTargetIndex =
    latestRunGroupIndex !== -1
      ? latestRunGroupIndex
      : items.findIndex((item) => item.kind === "event" && item.eventType === "run_started");

  const standalonePrompt =
    isWaitingForHuman && waitingCommentId === undefined ? task.needsHuman : undefined;

  return (
    <>
      {items.map((item, index) => (
        <TimelineItemEntry
          key={item.id}
          item={item}
          showNotificationToggle={index === toggleTargetIndex}
          task={task}
          storage={storage}
          agentName={agentName}
          waitingCommentId={waitingCommentId}
          onDeleteComment={onDeleteComment}
          run={run}
          projectNotificationLevel={projectNotificationLevel}
          onNotificationLevelChange={onNotificationLevelChange}
        />
      ))}
      {/* When needsHuman is set without an agent comment yet, highlight the question directly */}
      {standalonePrompt !== undefined && (
        <StandaloneNeedsHumanArticle agentName={agentName} prompt={standalonePrompt} />
      )}
    </>
  );
}
