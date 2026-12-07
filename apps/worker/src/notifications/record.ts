import { resolveRunNotificationLevel, type RealtimeEvent } from "@bitig/core";
import { D1NotificationStore } from "@bitig/storage-d1";
import { notificationChange, type NotificationChange, type NotificationContext } from "./drafts";

async function applyChange(store: D1NotificationStore, change: NotificationChange): Promise<number> {
  const { taskId, drafts, releaseDedupeKeys } = change;
  if (releaseDedupeKeys) await store.releaseDedupeKeys(taskId);
  if (drafts.length === 0) return 0;
  const scope = await store.taskScope(taskId);
  if (!scope || resolveRunNotificationLevel(scope.projectLevel, scope.taskLevel) === "silent") return 0;
  let written = 0;
  for (const draft of drafts) written += await store.record({ taskId, ...draft });
  return written;
}

/**
 * Saves the notifications an event raises; true when any were written. A failure is only logged:
 * the change the event describes has already been saved.
 */
export async function recordNotifications(
  db: D1Database,
  event: RealtimeEvent,
  { orgId, ...context }: NotificationContext & { readonly orgId: string },
): Promise<boolean> {
  const change = notificationChange(event, context);
  if (!change) return false;
  try {
    return (await applyChange(new D1NotificationStore(db, orgId), change)) > 0;
  } catch (error) {
    console.error("recording notifications failed", { orgId, type: event.type, taskId: change.taskId, error });
    return false;
  }
}
