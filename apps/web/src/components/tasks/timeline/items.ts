import type { AgentRun, Checkpoint, Comment, Task, TaskActivityEntry } from "@bitig/core";
import { STATE_LABELS } from "../t3-run-state";
import { STATUS_LABELS } from "./labels";

function formatActivityAction(entry: TaskActivityEntry): string {
  switch (entry.action) {
    case "created":
      return entry.toStatus && entry.toStatus !== "todo"
        ? `created task in ${STATUS_LABELS[entry.toStatus]}`
        : "created task";
    case "status_changed":
      if (entry.fromStatus && entry.toStatus) {
        return `moved from ${STATUS_LABELS[entry.fromStatus]} to ${STATUS_LABELS[entry.toStatus]}`;
      }
      return entry.toStatus ? `moved to ${STATUS_LABELS[entry.toStatus]}` : "changed status";
    case "completed":
      return "completed task";
    case "updated":
      return "updated task";
    case "dependency_override": {
      const verb = entry.toStatus === "done" ? "completed" : "started";
      return `${verb} despite unfinished ${entry.blockedBy?.join(", ") ?? "dependencies"}`;
    }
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

export function buildTimelineItems({
  task,
  comments,
  checkpoints,
  run,
  agentName,
  needsHumanClearedAt,
}: {
  readonly task: Task;
  readonly comments: readonly Comment[];
  readonly checkpoints: readonly Checkpoint[];
  readonly run: AgentRun | null;
  readonly agentName: string;
  readonly needsHumanClearedAt: string | null;
}): TimelineItem[] {
  const items: TimelineItem[] = [];

  if (run) {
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
  }

  for (const [idx, entry] of (task.activity ?? []).entries()) {
    if (entry.action === "created") continue;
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

  for (const cp of checkpoints) {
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

  if (task.needsHuman !== undefined) {
    items.push({
      kind: "event",
      id: `needs-human-set-${task.id}`,
      timestamp: task.updatedAt,
      sortOrder: 3,
      eventType: "needs_human_set",
      text: `Needs-human set: ${task.needsHuman}`,
    });
  } else if (needsHumanClearedAt !== null) {
    items.push({
      kind: "event",
      id: `needs-human-cleared-${task.id}`,
      timestamp: needsHumanClearedAt,
      sortOrder: 5,
      eventType: "needs_human_cleared",
      text: "Needs-human cleared",
    });
  }

  for (const comment of comments) {
    items.push({
      kind: "comment",
      id: `comment-${comment.id}`,
      timestamp: comment.createdAt,
      sortOrder: 3,
      comment,
    });
  }

  // Newest first: the chat reads from the top down to the oldest entry.
  return items.sort((a, b) => {
    const diff = parseTimeMs(b.timestamp) - parseTimeMs(a.timestamp);
    if (diff !== 0) return diff;
    return b.sortOrder - a.sortOrder;
  });
}
