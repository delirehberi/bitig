import type { AgentRun, ProjectT3Thread } from "@bitig/core";
import { requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { requireThreadProject } from "./project-thread-scope";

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

export async function resolveOriginatingProjectThreadHostId(
  deps: T3ServiceDeps,
  projectId: string | null,
  existingThread: ProjectT3Thread,
): Promise<string | undefined> {
  await requireThreadProject(deps.storage, projectId);
  return requireRecordedHostId(existingThread.hostId);
}
