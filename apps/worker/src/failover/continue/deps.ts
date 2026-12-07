import { toTimestamp, type AgentRun, type AgentRuntime, type StorageProvider } from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";

export interface FailoverDeps {
  store: Pick<
    T3D1Store,
    "claimAgentRunFailover" | "getAgentRunByTaskId" | "listRunLevels" | "getProjectRunSettings" | "providerFailover"
  >;
  storage: Pick<StorageProvider, "getTask" | "updateTask" | "addComment" | "getCheckpoints">;
  runtime: Pick<
    AgentRuntime,
    "capabilities" | "listModels" | "switchModel" | "send" | "launch" | "readRun" | "readContinuationContext"
  >;
  /** Author of the comments Bitig records on the task. */
  commentAuthor: string;
  now?: (() => number) | undefined;
}

/** A run whose host, provider and model are known; failover needs all three. */
export type PlacedRun = AgentRun & { hostId: string; providerInstanceId: string; model: string };

export function isPlaced(run: AgentRun): run is PlacedRun {
  return Boolean(run.hostId && run.providerInstanceId && run.model);
}

export function iso(epochMs: number): string {
  return toTimestamp(new Date(epochMs));
}

export async function latestCheckpointAt(deps: FailoverDeps, taskId: string): Promise<string | undefined> {
  const checkpoints = await deps.storage.getCheckpoints(taskId);
  let latest: string | undefined;
  for (const checkpoint of checkpoints) {
    if (!latest || Date.parse(checkpoint.createdAt) > Date.parse(latest)) latest = checkpoint.createdAt;
  }
  return latest;
}

export async function requireHuman(deps: FailoverDeps, taskId: string, message: string): Promise<void> {
  await deps.storage.updateTask(taskId, { needsHuman: message });
  await deps.storage.addComment({ taskId, body: message, authorType: "agent", author: deps.commentAuthor });
}

export async function reread(deps: FailoverDeps, run: AgentRun): Promise<AgentRun> {
  return (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run;
}

export function currentTime(deps: FailoverDeps): number {
  return deps.now?.() ?? Date.now();
}
