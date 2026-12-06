import {
  type AgentRunState,
  deriveLiveAgentRunState,
  isActiveAgentRunState,
  NotFoundError,
  type ProjectT3Thread,
  type UpdateProjectT3ThreadInput,
} from "@bitig/core";
import { T3McpError } from "../client";
import { createActiveT3McpClient } from "./connection";
import type { T3ServiceDeps } from "./deps";
import { resolveOriginatingProjectThreadHostId } from "./originating-host";
import { requireThreadProject } from "./project-thread-scope";

async function settleProjectThreadOnHost(
  deps: T3ServiceDeps,
  projectId: string | null,
  existing: ProjectT3Thread,
  now: number,
): Promise<{ readonly targetHostId: string | undefined; readonly state: AgentRunState }> {
  const targetHostId = await resolveOriginatingProjectThreadHostId(deps, projectId, existing);
  const mcpClient = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: targetHostId,
    fetchFn: deps.fetchFn,
    now,
  });
  const live = await mcpClient.readThreadLiveStatus(existing.threadId);
  const liveState = deriveLiveAgentRunState({
    thread: live.thread,
    recentRuns: live.recentRuns,
    pendingRequestIds: live.pendingRequestIds,
  });
  let interrupted = false;
  if (liveState === "working" || liveState === "waiting_for_approval") {
    try {
      await mcpClient.interruptThread(existing.threadId);
      interrupted = true;
    } catch (err) {
      // The turn may finish between reading its state and interrupting it.
      const alreadyStopped =
        err instanceof T3McpError &&
        err.code === "tool_error" &&
        /^(?:thread is not running|no active run)(?:[.!]|$)/i.test(err.message.trim());
      if (!alreadyStopped) throw err;
    }
  }
  await mcpClient.settleThread(existing.threadId);
  const state: AgentRunState =
    interrupted || isActiveAgentRunState(liveState) ? "stopped" : liveState;
  return { targetHostId, state };
}

/** Settle on the originating host before removing the project record, so failures remain retryable. */
export async function settleProjectT3Thread(
  deps: T3ServiceDeps,
  projectId: string | null,
  threadId: string,
  hostId?: string,
): Promise<void> {
  await requireThreadProject(deps.storage, projectId);
  const existing = await deps.store.getProjectThread(projectId, threadId, hostId);
  if (!existing) throw new NotFoundError("t3_thread", threadId);

  const now = deps.now ? deps.now() : Date.now();
  const { targetHostId } = await settleProjectThreadOnHost(deps, projectId, existing, now);
  await deps.store.deleteProjectThread(projectId, existing.threadId, targetHostId);
}

/**
 * Renames, pins/unpins, or archives/unarchives a project conversation (#BIT-273).
 * Archiving settles the T3 thread on its originating host using the #BIT-142 settle flow before
 * setting `archivedAt`, so retryable host failures keep the conversation visible in the list.
 */
export async function updateProjectT3Thread(
  deps: T3ServiceDeps,
  projectId: string | null,
  threadId: string,
  input: UpdateProjectT3ThreadInput,
  hostId?: string,
): Promise<ProjectT3Thread> {
  await requireThreadProject(deps.storage, projectId);
  const existing = await deps.store.getProjectThread(projectId, threadId, hostId);
  if (!existing) {
    throw new NotFoundError("t3_thread", threadId);
  }

  const now = deps.now ? deps.now() : Date.now();
  let settledHostId: string | undefined;
  let settledState: AgentRunState | undefined;
  if (input.archived === true && existing.archivedAt === undefined) {
    const settled = await settleProjectThreadOnHost(deps, projectId, existing, now);
    settledHostId = settled.targetHostId;
    settledState = settled.state;
  }

  const trimmedTitle = input.title?.trim();
  let pinnedAtPatch: number | null | undefined;
  if (input.pinned !== undefined) {
    pinnedAtPatch = input.pinned ? now : null;
  } else if (input.archived === true && existing.pinnedAt !== undefined) {
    pinnedAtPatch = null;
  }

  let archivedAtPatch: number | null | undefined;
  if (input.archived === true && existing.archivedAt === undefined) {
    archivedAtPatch = now;
  } else if (input.archived === false && existing.archivedAt !== undefined) {
    archivedAtPatch = null;
  }

  const updated = await deps.store.updateProjectThread(projectId, existing.threadId, {
    hostId: settledHostId ?? existing.hostId ?? hostId,
    ...(trimmedTitle !== undefined ? { title: trimmedTitle, titleSource: "manual" } : {}),
    ...(pinnedAtPatch !== undefined ? { pinnedAt: pinnedAtPatch } : {}),
    ...(archivedAtPatch !== undefined ? { archivedAt: archivedAtPatch } : {}),
    ...(settledState !== undefined ? { state: settledState } : {}),
  });
  return updated ?? existing;
}
