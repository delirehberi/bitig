import type { TaskActivityEntry, Task } from "../types";
import { COMPLETED_TASK_STATUS, DEFAULT_OVERRIDE_ACTOR } from "../constants";

interface BuildUpdateActivityEntryOptions {
  readonly previousStatus: Task["status"];
  readonly nextStatus: Task["status"];
  readonly actor: string;
  readonly timestamp: string;
  readonly user?: ActorUserContext | undefined;
}

interface AppendActivityOptions {
  readonly task: Task;
  readonly nextStatus: Task["status"];
  readonly actor: string | undefined;
  readonly timestamp: string;
  readonly overrideBlockedBy?: readonly string[] | undefined;
  readonly user?: ActorUserContext | undefined;
}
export interface ActorUserContext {
  readonly userId?: string | undefined;
  readonly userAvatarUrl?: string | undefined;
}

export function withUserFields(entry: TaskActivityEntry, user?: ActorUserContext): TaskActivityEntry {
  const next: TaskActivityEntry = { ...entry };
  if (user?.userId !== undefined) next.userId = user.userId;
  if (user?.userAvatarUrl !== undefined) next.userAvatarUrl = user.userAvatarUrl;
  return next;
}

function buildUpdateActivityEntry({
  previousStatus,
  nextStatus,
  actor,
  timestamp,
  user,
}: BuildUpdateActivityEntryOptions): TaskActivityEntry {
  if (nextStatus !== previousStatus) {
    return withUserFields(
      {
        action: nextStatus === COMPLETED_TASK_STATUS ? "completed" : "status_changed",
        actor,
        timestamp,
        fromStatus: previousStatus,
        toStatus: nextStatus,
      },
      user,
    );
  }
  return withUserFields(
    {
      action: "updated",
      actor,
      timestamp,
    },
    user,
  );
}

/**
 * The task's activity after a change to `nextStatus`. A status change that overrides unfinished
 * dependencies (`overrideBlockedBy`) records a `dependency_override` entry first, even without an
 * actor, so the override always shows; the change itself is recorded only with an actor.
 */
export function appendActivity({
  task,
  nextStatus,
  actor,
  timestamp,
  overrideBlockedBy,
  user,
}: AppendActivityOptions): TaskActivityEntry[] | undefined {
  const entries: TaskActivityEntry[] = [];
  if (overrideBlockedBy !== undefined && overrideBlockedBy.length > 0 && nextStatus !== task.status) {
    entries.push(
      withUserFields(
        {
          action: "dependency_override",
          actor: actor ?? DEFAULT_OVERRIDE_ACTOR,
          timestamp,
          fromStatus: task.status,
          toStatus: nextStatus,
          blockedBy: [...overrideBlockedBy],
        },
        user,
      ),
    );
  }
  if (actor !== undefined) {
    entries.push(
      buildUpdateActivityEntry({
        previousStatus: task.status,
        nextStatus: nextStatus,
        actor: actor,
        timestamp: timestamp,
        user: user,
      }),
    );
  }
  return entries.length === 0 ? task.activity : [...(task.activity ?? []), ...entries];
}
