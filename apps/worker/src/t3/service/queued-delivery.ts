import type { Comment } from "@bitig/core";
import type { T3ServiceDeps } from "./deps";
import type { T3McpClient } from "../client/client";
import type { T3QueuedRequest } from "@bitig/storage-d1";

/** What a drain of one task's queue did so far. It stays readable when a later step throws. */
export interface DrainProgress {
  dispatched: boolean;
  switchComment?: Comment | undefined;
}

/** One claimed request and the host it goes to. */
export interface QueuedDelivery {
  readonly claimed: T3QueuedRequest;
  readonly mcpClient: T3McpClient;
  readonly hostId: string | undefined;
  readonly now: number;
  readonly progress: DrainProgress;
}

/** Marks the request as sent. `false` means another dispatcher took over the claim. */
export async function markAttempted(deps: T3ServiceDeps, { claimed }: QueuedDelivery): Promise<boolean> {
  const claimToken = claimed.claim_token;
  return Boolean(claimToken) && claimToken !== null && deps.store.requests.markAttempted(claimed.id, claimToken);
}

export async function finishDelivered(deps: T3ServiceDeps, { claimed, now, progress }: QueuedDelivery): Promise<void> {
  await deps.store.requests.finish(claimed, "delivered", now);
  progress.dispatched = true;
}
