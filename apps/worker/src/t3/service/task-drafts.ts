import type { ProjectT3Thread, User } from "@bitig/core";
import { applyUserOpts } from "../../auth/guard-options";
import { currentTime, makeValidationIssue, type T3ServiceDeps } from "./deps";
import { requireProjectThread } from "./project-thread-scope";
import { updateProjectT3Thread } from "./project-thread-update";

export interface CreateT3TaskDraftsOptions {
  /** The distillation the person reviewed. */
  readonly distilledAt: string;
  readonly hostId?: string | undefined;
  /** The authenticated user of the request, recorded as the drafts' creator. */
  readonly user?: User | undefined;
}

async function createDrafts(
  deps: T3ServiceDeps,
  thread: ProjectT3Thread,
  { projectId, user }: { projectId: string; user: User | undefined },
): Promise<void> {
  const { taskProposal, distilledAt } = thread;
  if (!taskProposal || distilledAt === undefined || taskProposal.createdAt !== undefined) return;
  const drafts = await deps.store.createTaskDrafts({
    projectId,
    conversationId: thread.id,
    distilledAt: Date.parse(distilledAt),
    proposal: taskProposal,
    now: currentTime(deps),
    creator: applyUserOpts(undefined, { user, strictHumanAttribution: true }),
  });
  for (const task of drafts) {
    await deps.publishRealtime?.({ type: "task.created", task });
  }
  const profiled = new Set(taskProposal.tasks.filter((task) => task.runProfile).map((task) => task.id));
  for (const { id } of drafts.filter((task) => profiled.has(task.id))) {
    await deps.publishRealtime?.({ type: "task_run_profile.updated", taskId: id });
  }
}

/**
 * Creates the tasks a person reviewed in a conversation as drafts waiting for approval, then archives
 * the conversation if Distill was asked to (#BIT-395). Safe to repeat: a created proposal stays as it is.
 */
export async function createT3TaskDrafts(
  deps: T3ServiceDeps,
  projectId: string,
  threadId: string,
  options: CreateT3TaskDraftsOptions,
): Promise<ProjectT3Thread> {
  const thread = await requireProjectThread(deps, projectId, threadId, options.hostId);
  if (thread.distilledAt !== options.distilledAt || !thread.taskProposal || thread.taskProposal.error !== undefined) {
    makeValidationIssue("distilledAt", "The proposed tasks changed. Review them again before creating drafts.");
  }
  await createDrafts(deps, thread, { projectId, user: options.user });
  if (thread.distillArchiveRequested === true) {
    await updateProjectT3Thread(deps, { projectId, threadId, hostId: thread.hostId }, { archived: true });
    await deps.store.updateProjectThread(projectId, threadId, {
      hostId: thread.hostId,
      distillArchiveRequested: false,
    });
  }
  return requireProjectThread(deps, projectId, threadId, thread.hostId);
}
