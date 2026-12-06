import {
  type AgentRunState,
  isActiveAgentRunState,
  NotFoundError,
  type Project,
  type ProjectT3Thread,
  type StorageProvider,
} from "@bitig/core";

/** Project-level thread states that `t3_thread_list` reconciliation turns offline when T3 is unreachable. */
export function toOfflineIfActive(thread: ProjectT3Thread): AgentRunState {
  return isActiveAgentRunState(thread.state) ? "offline" : thread.state;
}

export async function requireProject(storage: StorageProvider, projectId: string): Promise<Project> {
  const project = await storage.getProject(projectId);
  if (!project) {
    throw new NotFoundError("project", projectId);
  }
  return project;
}

/** A conversation's project must exist; `null` is a conversation without one (#BIT-277). */
export async function requireThreadProject(storage: StorageProvider, projectId: string | null): Promise<void> {
  if (projectId !== null) {
    await requireProject(storage, projectId);
  }
}
