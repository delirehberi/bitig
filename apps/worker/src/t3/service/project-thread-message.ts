import {
  buildProjectT3ModelSwitchNotice,
  NotFoundError,
  type ProjectT3Thread,
  type T3ModelSelection,
} from "@bitig/core";
import { createActiveT3McpClient } from "./connection";
import type { T3ServiceDeps } from "./deps";
import { switchT3ThreadModel } from "./model-switch";
import { resolveOriginatingProjectThreadHostId } from "./originating-host";
import { requireThreadProject } from "./project-thread-scope";

export interface SendProjectT3MessageOptions {
  hostId?: string | undefined;
  body: string;
  modelSelection?: T3ModelSelection | undefined;
}

/**
 * Sends a follow-up to a project-level thread (#BIT-127). Only threads Bitig recorded for this
 * project can be messaged, and the message always goes to the thread's originating `hostId` (#BIT-147)
 * so reattaching the project to another host cannot reroute historical threads.
 */
export async function sendProjectT3Message(
  deps: T3ServiceDeps,
  projectId: string | null,
  threadId: string,
  options: SendProjectT3MessageOptions,
): Promise<ProjectT3Thread> {
  await requireThreadProject(deps.storage, projectId);
  const existing = await deps.store.getProjectThread(projectId, threadId, options.hostId);
  if (!existing) {
    throw new NotFoundError("t3_thread", threadId);
  }

  const now = deps.now ? deps.now() : Date.now();
  const targetHostId = await resolveOriginatingProjectThreadHostId(deps, projectId, existing);
  const mcpClient = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: targetHostId,
    fetchFn: deps.fetchFn,
    now,
  });

  let thread = existing;
  let switchedTo: string | undefined;
  if (options.modelSelection) {
    const selection = options.modelSelection;
    const switched = await switchT3ThreadModel(mcpClient, existing.threadId, existing, selection);
    if (switched) {
      thread = (await deps.store.updateProjectThreadModel(projectId, threadId, { selection, now, hostId: targetHostId })) ?? existing;
      switchedTo = switched.to;
    }
  }

  const body = options.body.trim();
  const prompt = switchedTo ? `${buildProjectT3ModelSwitchNotice(switchedTo)}\n\n${body}` : body;
  await mcpClient.sendThreadMessage({ threadId: existing.threadId, prompt });

  return (
    (await deps.store.updateProjectThreadState(projectId, threadId, {
      state: "working",
      ...(existing.archivedAt !== undefined ? { archivedAt: null } : {}),
      now,
      hostId: targetHostId,
    })) ?? thread
  );
}
