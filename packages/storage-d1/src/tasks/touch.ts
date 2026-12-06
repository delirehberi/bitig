import { eq } from "drizzle-orm";
import { touchTaskEntity, type OperationOptions, type Task } from "@bitig/core";
import type { D1Context } from "../context";
import { tasks, type TaskRecord } from "../schema";
import { activityColumn, recordToTask } from "./records";

export function userIdentity(opts?: OperationOptions) {
  return { userId: opts?.userId, userAvatarUrl: opts?.userAvatarUrl };
}

/** The task as it looks after a child record (comment, attachment) was added to it. */
export function touchedTask(ctx: D1Context, row: TaskRecord, opts?: OperationOptions): Task {
  return touchTaskEntity(recordToTask(row), ctx.deps.clock(), opts?.actor, userIdentity(opts));
}

export async function saveTouchedTask(ctx: D1Context, task: Task): Promise<void> {
  await ctx.db
    .update(tasks)
    .set({
      updatedBy: task.updatedBy ?? null,
      activity: activityColumn(task),
      updatedAt: Date.parse(task.updatedAt),
    })
    .where(eq(tasks.id, task.id));
}
