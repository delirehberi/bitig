import {
  NotFoundError,
  type Project,
  type ProjectProposal,
  type ProjectT3Thread,
  type T3ThreadMessage,
  toTimestamp,
} from "@bitig/core";
import { chooseTaskRoles, roleFields } from "../../role-routing/service";
import { buildProjectDraftFollowUp, extractProjectDraft } from "../project-draft";
import type { T3ServiceDeps } from "./deps";
import { sendProjectT3Message } from "./project-thread-message";

/**
 * Asks the agent of a conversation without a project to draft one (#BIT-277). The reply is captured
 * when messages are read. A conversation that already awaits a draft is returned unchanged.
 */
export async function requestProjectDraft(
  deps: T3ServiceDeps,
  threadId: string,
  hostId?: string,
): Promise<ProjectT3Thread> {
  const existing = await deps.store.getProjectThread(null, threadId, hostId);
  if (!existing) {
    throw new NotFoundError("t3_thread", threadId);
  }
  if (existing.proposalRequestedAt !== undefined) {
    return existing;
  }

  const now = deps.now ? deps.now() : Date.now();
  await deps.store.updateProjectThread(null, existing.threadId, { hostId: existing.hostId, proposalRequestedAt: now });
  try {
    return await sendProjectT3Message(deps, null, threadId, {
      body: buildProjectDraftFollowUp(toTimestamp(new Date(now))),
      hostId,
    });
  } catch (err) {
    await deps.store.updateProjectThread(null, existing.threadId, {
      hostId: existing.hostId,
      proposalRequestedAt: null,
    });
    throw err;
  }
}

export async function captureProjectDraft(
  deps: T3ServiceDeps,
  thread: ProjectT3Thread,
  messages: readonly T3ThreadMessage[],
): Promise<ProjectT3Thread> {
  if (thread.proposalRequestedAt === undefined) {
    return thread;
  }
  const draft = extractProjectDraft(messages, thread.proposalRequestedAt);
  if (!draft) {
    return thread;
  }
  return (
    (await deps.store.updateProjectThread(null, thread.threadId, {
      hostId: thread.hostId,
      projectProposal: draft,
      proposalRequestedAt: null,
      updatedAt: deps.now ? deps.now() : Date.now(),
    })) ?? thread
  );
}

export interface CreateProjectFromConversationOptions {
  readonly proposal: ProjectProposal;
  readonly hostId?: string | undefined;
  readonly actor?: string | undefined;
}

/**
 * Creates the project a person confirmed from a conversation without one, adds its first tasks as
 * drafts waiting for approval, and moves the conversation into the project (#BIT-277). A failure
 * removes the new project again, so a retry starts clean.
 */
export async function createProjectFromConversation(
  deps: T3ServiceDeps,
  threadId: string,
  options: CreateProjectFromConversationOptions,
): Promise<{ readonly project: Project; readonly thread: ProjectT3Thread }> {
  const existing = await deps.store.getProjectThread(null, threadId, options.hostId);
  if (!existing) {
    throw new NotFoundError("t3_thread", threadId);
  }
  const { tasks, ...projectInput } = options.proposal;
  const project = await deps.storage.createProject(projectInput);
  try {
    const routings = await chooseTaskRoles(
      deps,
      tasks.map((task) => ({ projectId: project.id, title: task.title, description: task.description })),
    );
    for (const [index, task] of tasks.entries()) {
      const routing = routings?.[index];
      const saved = await deps.storage.saveTask({
        ...task,
        ...(routing === undefined ? {} : roleFields(routing)),
        projectId: project.id,
        order: index,
        pendingApproval: true,
        sourceThreadId: existing.id,
      });
      if (routing !== undefined) {
        await deps.storage.addComment({ taskId: saved.id, ...routing.comment });
      }
    }
    const thread = await deps.store.assignThreadProject(existing.id, project.id, deps.now ? deps.now() : Date.now());
    if (!thread) {
      throw new NotFoundError("t3_thread", threadId);
    }
    return { project, thread };
  } catch (err) {
    await deps.storage.deleteProject(project.id);
    throw err;
  }
}
