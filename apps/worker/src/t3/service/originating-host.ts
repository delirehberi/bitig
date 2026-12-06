import type { AgentRun } from "@bitig/core";
import { requireRecordedHostId, type T3ServiceDeps } from "./deps";

export async function resolveOriginatingTaskHostId(
  deps: T3ServiceDeps,
  taskId: string,
  existingRun?: AgentRun,
): Promise<string | undefined> {
  const run = existingRun ?? (await deps.store.getAgentRunByTaskId(taskId));
  if (run) {
    return requireRecordedHostId(run.hostId);
  }
  const task = await deps.storage.getTask(taskId);
  if (!task) {
    return undefined;
  }
  const mapping = await deps.store.getProjectMapping(task.projectId);
  return mapping?.hostId;
}
