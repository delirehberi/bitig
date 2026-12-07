import {
  type AgentRunState,
  isActiveAgentRunState,
  type ProjectT3Thread,
  type UpdateProjectT3ThreadInput,
} from "@bitig/core";
import { T3McpError } from "../client";
import { currentTime, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { omitUndefined } from "../records";
import { connectT3Host } from "./connection";
import { requireProjectThread } from "./project-thread-scope";
import { liveThreadState } from "./thread-state";

async function settleProjectThreadOnHost(
  deps: T3ServiceDeps,
  existing: ProjectT3Thread,
  now: number,
): Promise<{ readonly targetHostId: string; readonly state: AgentRunState }> {
  const targetHostId = requireRecordedHostId(existing.hostId);
  const mcpClient = await connectT3Host(deps, targetHostId, now);
  const liveState = liveThreadState(await mcpClient.readThreadLiveStatus(existing.threadId));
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
  const state: AgentRunState = interrupted || isActiveAgentRunState(liveState) ? "stopped" : liveState;
  return { targetHostId, state };
}

/** Settle on the originating host before removing the project record, so failures remain retryable. */
export async function settleProjectT3Thread(
  deps: T3ServiceDeps,
  projectId: string | null,
  threadId: string,
  hostId?: string,
): Promise<void> {
  const existing = await requireProjectThread(deps, projectId, threadId, hostId);

  const now = currentTime(deps);
  const { targetHostId } = await settleProjectThreadOnHost(deps, existing, now);
  await deps.store.deleteProjectThread(projectId, existing.threadId, targetHostId);
}

/** A date to set, `null` to clear it, or `undefined` to leave it as it is. */
type DatePatch = number | null | undefined;

/** Archiving also unpins, unless the same update sets the pin. */
function pinnedAtPatch(
  { pinned, archived }: UpdateProjectT3ThreadInput,
  thread: ProjectT3Thread,
  now: number,
): DatePatch {
  if (pinned !== undefined) return pinned ? now : null;
  return archived === true && thread.pinnedAt !== undefined ? null : undefined;
}

function archivedAtPatch({ archived }: UpdateProjectT3ThreadInput, thread: ProjectT3Thread, now: number): DatePatch {
  const isArchived = thread.archivedAt !== undefined;
  if (archived === undefined || archived === isArchived) return undefined;
  return archived ? now : null;
}

/**
 * Renames, pins/unpins, or archives/unarchives a project conversation (#BIT-273).
 * Archiving settles the T3 thread on its originating host using the #BIT-142 settle flow before
 * setting `archivedAt`, so retryable host failures keep the conversation visible in the list.
 */
export async function updateProjectT3Thread(
  deps: T3ServiceDeps,
  target: {
    readonly projectId: string | null;
    readonly threadId: string;
    readonly hostId?: string | undefined;
  },
  input: UpdateProjectT3ThreadInput,
): Promise<ProjectT3Thread> {
  const { projectId, threadId, hostId } = target;
  const existing = await requireProjectThread(deps, projectId, threadId, hostId);
  const now = currentTime(deps);
  const archivedAt = archivedAtPatch(input, existing, now);
  const settled = archivedAt ? await settleProjectThreadOnHost(deps, existing, now) : undefined;

  const title = input.title?.trim();
  const updated = await deps.store.updateProjectThread(projectId, existing.threadId, {
    hostId: settled?.targetHostId ?? existing.hostId ?? hostId,
    ...(title !== undefined ? { title, titleSource: "manual" } : {}),
    ...omitUndefined({ pinnedAt: pinnedAtPatch(input, existing, now), archivedAt, state: settled?.state }),
  });
  return updated ?? existing;
}
