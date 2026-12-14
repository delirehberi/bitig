import { env } from "cloudflare:workers";
import { type AgentRun, type AgentRunState, DEFAULT_ORGANISATION_ID, defaultIdGenerator, type Task } from "@bitig/core";
import { D1WorkStallStore } from "@bitig/storage-d1";
import type { WorkStallActionDeps } from "../../src/work-stall/actions";
import { syncWorkStalls } from "../../src/work-stall/sync";
import { deps, HOST_ID, queues, sim, storage, store } from "./work-queue-dispatch";

export const MINUTE_MS = 60_000;

export function stallDeps(): WorkStallActionDeps {
  return {
    db: env.DB,
    orgId: DEFAULT_ORGANISATION_ID,
    t3: deps,
    queueStore: queues,
    thresholds: { graceMs: 15 * MINUTE_MS, queueIdleMs: 30 * MINUTE_MS },
  };
}

export const openStalls = () => new D1WorkStallStore(env.DB, DEFAULT_ORGANISATION_ID).listOpen();

/** Detects stalls `minutes` later on the test clock and resolves to the open ones. */
export async function stallsAfter(minutes: number) {
  sim.tick += minutes * MINUTE_MS;
  await syncWorkStalls(stallDeps());
  return openStalls();
}

/** Puts `task` in progress with a run in `state`, as if its session had been launched now. */
export async function startedRun(task: Task, state: AgentRunState): Promise<AgentRun> {
  await storage.updateTask(task.id, { status: "in_progress" });
  return store.saveAgentRun({
    id: defaultIdGenerator(),
    taskId: task.id,
    hostId: HOST_ID,
    t3ProjectId: "project",
    threadId: `thread-of-${task.id}`,
    state,
    startedAt: sim.tick,
    updatedAt: sim.tick,
  });
}

/** Makes the fake host answer reads with a thread in `status` whose last item is `lastItem`. */
export function answerThreadReads(status: "completed" | "running", lastItem?: { type: string; text: string }): void {
  const at = new Date(sim.tick).toISOString();
  const items = lastItem ? [{ itemId: "item-1", position: 0, updatedAt: at, createdAt: at, ...lastItem }] : [];
  const activeRunId = status === "running" ? "turn-1" : null;
  const thread = {
    status: status === "running" ? "running" : "idle",
    activeRunId,
    pendingRequestCount: 0,
    updatedAt: at,
  };
  sim.onToolCall = (name) =>
    name === "t3_thread_read"
      ? { payload: { thread: { ...thread, itemCount: items.length }, items, recentRuns: [{ status }] } }
      : undefined;
}
