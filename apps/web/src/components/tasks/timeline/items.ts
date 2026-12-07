import type { AgentRun, Checkpoint, Comment, RunMilestone, Task, TaskActivityEntry } from "@bitig/core";
import { STATE_LABELS } from "../t3-run-state";
import { STATUS_LABELS } from "./labels";
import { groupRunMilestones, isDuringRun, type RunGroup } from "./run-groups";

function formatStatusChangedAction(entry: TaskActivityEntry): string {
  if (entry.fromStatus && entry.toStatus) {
    return `moved from ${STATUS_LABELS[entry.fromStatus]} to ${STATUS_LABELS[entry.toStatus]}`;
  }
  return entry.toStatus ? `moved to ${STATUS_LABELS[entry.toStatus]}` : "changed status";
}

function formatDependencyOverrideAction(entry: TaskActivityEntry): string {
  const verb = entry.toStatus === "done" ? "completed" : "started";
  return `${verb} despite unfinished ${entry.blockedBy?.join(", ") ?? "dependencies"}`;
}

function formatActivityAction(entry: TaskActivityEntry): string {
  switch (entry.action) {
    case "created":
      return entry.toStatus && entry.toStatus !== "todo"
        ? `created task in ${STATUS_LABELS[entry.toStatus]}`
        : "created task";
    case "status_changed":
      return formatStatusChangedAction(entry);
    case "completed":
      return "completed task";
    case "updated":
      return "updated task";
    case "dependency_override":
      return formatDependencyOverrideAction(entry);
  }
}

export type TimelineItem =
  | {
      readonly kind: "comment";
      readonly id: string;
      readonly timestamp: string;
      readonly sortOrder: number;
      readonly comment: Comment;
    }
  | {
      readonly kind: "run";
      readonly id: string;
      readonly timestamp: string;
      readonly sortOrder: number;
      readonly group: RunGroup;
      readonly defaultOpen: boolean;
    }
  | {
      readonly kind: "event";
      readonly id: string;
      readonly timestamp: string;
      readonly sortOrder: number;
      readonly eventType:
        | "run_started"
        | "run_ended"
        | "checkpoint"
        | "activity"
        | "needs_human_set"
        | "needs_human_cleared";
      readonly actor?: string | undefined;
      readonly text: string;
      readonly monoDetail?: string | undefined;
    };

function parseTimeMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/** The start and end lines of a run that saved no milestones; a grouped run's header replaces them. */
function runEvents(run: AgentRun, agentName: string): TimelineItem[] {
  const items: TimelineItem[] = [];
  const details = [
    ...(run.model ? [run.model] : []),
    ...(run.workspaceStrategy === "worktree" ? ["worktree"] : []),
  ].join(" · ");
  items.push({
    kind: "event",
    id: `run-started-${run.id}`,
    timestamp: run.startedAt,
    sortOrder: 1,
    eventType: "run_started",
    actor: agentName,
    text: "started a T3 run",
    ...(details ? { monoDetail: details } : {}),
  });

  if (run.state === "finished" || run.state === "failed" || run.state === "stopped") {
    items.push({
      kind: "event",
      id: `run-ended-${run.id}-${run.state}`,
      timestamp: run.updatedAt,
      sortOrder: 4,
      eventType: "run_ended",
      actor: agentName,
      text: `run ${STATE_LABELS[run.state]}`,
    });
  }
  return items;
}

/** One entry per run with milestones, at the time of its latest one; the newest starts open. */
function runGroupItems(groups: readonly RunGroup[]): TimelineItem[] {
  const newest = Math.max(...groups.map((group) => Date.parse(group.startedAt)));
  return groups.map((group) => ({
    kind: "run",
    id: `run-${group.runId}`,
    timestamp: group.lastEventAt,
    sortOrder: 4,
    group,
    defaultOpen: Date.parse(group.startedAt) === newest,
  }));
}

function activityTimelineItems(task: Task, groups: readonly RunGroup[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const [idx, entry] of (task.activity ?? []).entries()) {
    if (entry.action === "created") continue;
    // "updated task" says nothing; during a grouped run the milestones say what changed.
    if (entry.action === "updated" && isDuringRun(groups, entry.timestamp)) continue;
    items.push({
      kind: "event",
      id: `activity-${entry.timestamp}-${entry.action}-${String(idx)}`,
      timestamp: entry.timestamp,
      sortOrder: 2,
      eventType: "activity",
      actor: entry.actor,
      text: formatActivityAction(entry),
    });
  }
  return items;
}

function checkpointTimelineItems(
  checkpoints: readonly Checkpoint[],
  groups: readonly RunGroup[],
): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const cp of checkpoints) {
    if (isDuringRun(groups, cp.createdAt)) continue;
    items.push({
      kind: "event",
      id: `checkpoint-${cp.id}`,
      timestamp: cp.createdAt,
      sortOrder: 3,
      eventType: "checkpoint",
      actor: cp.createdBy,
      text: `Checkpoint saved: “${cp.stateSnapshot.summary}”`,
    });
  }
  return items;
}

function needsHumanTimelineItems(task: Task, needsHumanClearedAt: string | null): TimelineItem[] {
  if (task.needsHuman !== undefined) {
    return [
      {
        kind: "event",
        id: `needs-human-set-${task.id}`,
        timestamp: task.updatedAt,
        sortOrder: 3,
        eventType: "needs_human_set",
        text: `Needs-human set: ${task.needsHuman}`,
      },
    ];
  }
  if (needsHumanClearedAt !== null) {
    return [
      {
        kind: "event",
        id: `needs-human-cleared-${task.id}`,
        timestamp: needsHumanClearedAt,
        sortOrder: 5,
        eventType: "needs_human_cleared",
        text: "Needs-human cleared",
      },
    ];
  }
  return [];
}

interface BuildTimelineItemsOptions {
  readonly task: Task;
  readonly comments: readonly Comment[];
  readonly checkpoints: readonly Checkpoint[];
  readonly run: AgentRun | null;
  readonly agentName: string;
  readonly needsHumanClearedAt: string | null;
  readonly milestones?: readonly RunMilestone[] | undefined;
  readonly now?: Date | undefined;
}

export function buildTimelineItems({
  task,
  comments,
  checkpoints,
  run,
  agentName,
  needsHumanClearedAt,
  milestones = [],
  now = new Date(),
}: BuildTimelineItemsOptions): TimelineItem[] {
  const groups = groupRunMilestones(milestones, run, now);
  const ungroupedRunItems =
    run && !groups.some((group) => group.runId === run.id) ? runEvents(run, agentName) : [];
  const commentItems: TimelineItem[] = comments.map((comment) => ({
    kind: "comment",
    id: `comment-${comment.id}`,
    timestamp: comment.createdAt,
    sortOrder: 3,
    comment,
  }));

  const items: TimelineItem[] = [
    ...runGroupItems(groups),
    ...ungroupedRunItems,
    ...activityTimelineItems(task, groups),
    ...checkpointTimelineItems(checkpoints, groups),
    ...needsHumanTimelineItems(task, needsHumanClearedAt),
    ...commentItems,
  ];

  // Newest first: the chat reads from the top down to the oldest entry.
  return items.sort((a, b) => {
    const diff = parseTimeMs(b.timestamp) - parseTimeMs(a.timestamp);
    return diff !== 0 ? diff : b.sortOrder - a.sortOrder;
  });
}
