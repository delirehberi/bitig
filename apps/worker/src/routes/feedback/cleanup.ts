import { defaultRuntimeDeps } from "@bitig/core";
import { D1FeedbackStore } from "@bitig/storage-d1";

export interface FeedbackCleanupOptions {
  readonly now?: Date | undefined;
  readonly retentionMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Purges `rejected` and `spam` rows in `feedback_entries` older than 30 days
 * (`FEEDBACK_PURGE_RETENTION_MS`) across all organisations (#BIT-179).
 */
export async function runScheduledFeedbackCleanup(
  env: Pick<Env, "DB">,
  options?: FeedbackCleanupOptions,
): Promise<number> {
  const nowDate = options?.now;
  const store = new D1FeedbackStore({
    db: env.DB,
    ...(nowDate !== undefined ? { deps: { ...defaultRuntimeDeps, clock: () => nowDate } } : {}),
  });
  return store.purgeExpiredEntries({
    allOrganisations: true,
    ...(nowDate !== undefined ? { now: nowDate } : {}),
    ...(options?.retentionMs !== undefined ? { retentionMs: options.retentionMs } : {}),
    ...(options?.signal !== undefined ? { signal: options.signal } : {}),
  });
}
