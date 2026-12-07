import { NOTIFICATION_RETENTION_DAYS } from "@bitig/core";
import { purgeNotificationsBefore } from "@bitig/storage-d1";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** A failure is only logged, so it cannot fail the rest of the cron run; the next one retries. */
export async function runScheduledNotificationCleanup(env: Pick<Env, "DB">, now = new Date()): Promise<void> {
  try {
    await purgeNotificationsBefore(env.DB, now.getTime() - NOTIFICATION_RETENTION_DAYS * MS_PER_DAY);
  } catch (error) {
    console.error("purging old notifications failed", { error });
  }
}
