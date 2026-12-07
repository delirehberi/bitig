/**
 * Continues a stopped run on another provider, in place (#BIT-297, plan sections 2 and 5).
 *
 * When a run stops on a usage limit, Bitig marks the provider `limited` on the host and moves the run
 * to the next provider at its level. On a temporary provider error it first retries the same provider
 * once after about 30 seconds; a second failure marks the provider `degraded` for 15 minutes and moves
 * the run. A run never moves back to a provider it has been on.
 *
 * When a provider answers "Requested entity was not found." (#BIT-336), a turn that failed at once on a
 * resumed session first gets one fresh session on the same model. Otherwise the provider is marked
 * `degraded` and the run moves without a same-model retry.
 *
 * Every step is a compare-and-set on the run (`claimAgentRunFailover`), so the cron and concurrent
 * live polls act on a stop once. While Bitig owns a run between steps it is `limited` with `resumeAt`:
 * the time a scheduled retry is due, or the end of a short lease while a switch is in flight. A lease
 * that expires (the worker died mid-step) is picked up by the next poll, and the step is repeated with
 * the same idempotency key.
 *
 * Only the `AgentRuntime` interface is used to talk to the host.
 */

export { continueAfterStop } from "./continue/after-stop";
export {
  CONTINUATION_LEASE_MS,
  DEGRADED_COOLDOWN_MS,
  TRANSIENT_RETRY_DELAY_MS,
  TRANSIENT_RETRY_PROMPT,
  UNKNOWN_RESET_MS,
} from "./continue/constants";
export { continueRunOnModel, FailoverConflictError } from "./continue/continue-on-model";
export type { FailoverDeps } from "./continue/deps";
export { listRunContinueOptions } from "./continue/picking";
export { resumeLimitedRun } from "./continue/resume";
export { resumeLimitedRunNow } from "./continue/resume-now";
export { isFailoverRun, isFailoverStop } from "./continue/stop";
