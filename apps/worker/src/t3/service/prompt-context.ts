import {
  type BuildT3LaunchPromptInput,
  loadLaunchPromptAttachments,
  type Project,
  type Task,
  taskCode,
} from "@bitig/core";
import { loadActiveApprovalGates } from "../approvals";
import { omitFalsy } from "../records";
import type { T3ServiceDeps } from "./deps";
import { labelTask } from "./umbrella-parent";

/** The umbrella task a session belongs to; its label is unknown when the task is gone. */
interface PromptParent {
  readonly taskId: string;
  readonly label: string | undefined;
}

async function parentLabel(
  deps: T3ServiceDeps,
  parent: Task | null,
  project: Project | undefined,
): Promise<string | undefined> {
  if (!parent) return undefined;
  return taskCode(parent, project) ?? labelTask(deps.storage, parent);
}

/**
 * Loads what a launch prompt shows besides the task itself. A task that no umbrella session started
 * still gets the attachments and code of its parent task.
 */
export async function loadPromptContext(
  deps: T3ServiceDeps,
  task: Task,
  project: Project | undefined,
  parent: PromptParent | undefined,
): Promise<
  Pick<
    BuildT3LaunchPromptInput,
    "comments" | "attachments" | "umbrellaAttachments" | "parentTaskCode" | "umbrellaTaskCode" | "approvalGates"
  >
> {
  const fallbackParentId = parent || task.parentId === task.id ? undefined : task.parentId;
  const umbrellaTaskId = parent?.taskId ?? fallbackParentId;
  const [comments, fallbackParent, attachments, approvalGates] = await Promise.all([
    deps.storage.getComments(task.id),
    fallbackParentId ? deps.storage.getTask(fallbackParentId) : null,
    loadLaunchPromptAttachments(deps.storage, { taskId: task.id, ...omitFalsy({ umbrellaTaskId }) }),
    loadActiveApprovalGates(deps, task),
  ]);
  return {
    comments,
    attachments: attachments.taskAttachments,
    umbrellaAttachments: attachments.umbrellaAttachments,
    parentTaskCode: parent?.label,
    umbrellaTaskCode: parent ? parent.label : await parentLabel(deps, fallbackParent, project),
    approvalGates,
  };
}
