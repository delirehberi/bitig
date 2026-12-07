/** Wait before the one same-provider retry after a temporary provider error. */
export const TRANSIENT_RETRY_DELAY_MS = 30_000;
/** How long a provider stays `degraded` after a second temporary error in a row. */
export const DEGRADED_COOLDOWN_MS = 15 * 60_000;
/** Limit window used when the stop text names no reset time. */
export const UNKNOWN_RESET_MS = 5 * 60 * 60_000;
/** How long a claimed switch or retry may take before the next poll repeats it. */
export const CONTINUATION_LEASE_MS = 60_000;
/** Failovers caused by provider errors allowed without progress; the next one asks a person. */
export const MAX_TRANSIENT_FAILOVERS = 3;

export const TRANSIENT_RETRY_PROMPT =
  "Continue where you left off. The last turn stopped because of a temporary provider error.";
