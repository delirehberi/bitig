/**
 * Work queue service (#BIT-202): turns a dashboard prompt into a plan preview,
 * confirms a plan into a persisted queue, and exposes the queue controls.
 *
 * The plan is always computed on the server from live task state. The confirm
 * step never trusts a plan sent by the client: it only accepts ticket codes,
 * approval ticks and run overrides, and re-runs the planner itself.
 */

export { confirmWorkQueue } from "./service/confirm";
export {
  type WorkQueueAction,
  changeWorkQueueState,
  skipWorkQueueEntry,
  takeOutStalledEntry,
} from "./service/controls";
export { listWorkQueues } from "./service/entry-views";
export { planWorkQueuePrompt } from "./service/planning";
export { retryWorkQueueEntry } from "./service/retry";
export { type WorkQueueActor, WorkQueueNothingToQueueError, type WorkQueueServiceDeps } from "./service/types";
