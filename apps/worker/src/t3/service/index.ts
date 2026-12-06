export { requireRecordedHostId, type T3ServiceDeps } from "./deps";
export {
  getT3ConnectionStatus,
  listT3HostConnectionStatuses,
  requireT3ConnectionForQueue,
  resolveActiveT3ConnectionAndClient,
  createActiveT3McpClient,
} from "./connection";
export { launchTaskInT3, startT3Thread } from "./launch";
export type { LaunchTaskInT3Options, LaunchTaskInT3Result } from "./launch-target";
export { resolveTaskLaunchRunSelection } from "./run-selection";
export { dispatchQueuedTaskT3Run, drainAllQueuedT3Runs } from "./queued-dispatch";
export { reportTaskT3GitMetadata, reportChildMerge } from "./git-metadata";
export { getTaskT3RunLiveStatus } from "./live-status";
export { listT3RunsLive } from "./runs-live";
export { handBackCompletedChildTask, handBackNeedsHumanChildTask } from "./child-handback";
export { reconcileUmbrellaAfterChildNeedsHumanResolved } from "./child-needs-human";
export {
  resumeTaskT3RunNow,
  continueTaskT3RunOnModel,
  listOrgProviderHealth,
  clearHostProviderHealth,
} from "./failover";
export { T3_BITIG_COMMENT_AUTHOR, T3_MODEL_SWITCH_COMMENT_AUTHOR } from "./comment-author";
export { buildT3CommentPrompt } from "./comment-prompt";
export { forwardCommentToT3Run, type ForwardCommentToT3Options } from "./comment-forward";
export { settleTaskT3Run, stopTaskT3Run } from "./run-actions";
export { getUmbrellaChildrenStatus } from "./umbrella-children";
export {
  startReadyChildrenInT3,
  type StartReadyChildrenInput,
  type StartedReadyChildSummary,
  type SkippedReadyChildSummary,
  type StartReadyChildrenResult,
} from "./start-children";
export { stopAllUmbrellaChildren } from "./stop-children";
export { respondToTaskT3Request } from "./pending-requests";
export {
  T3_CAPABILITIES_CACHE_TTL_SECONDS,
  listT3ModelCapabilities,
  readCachedCapabilitiesForOrg,
} from "./capabilities";
export { replyToTaskT3Run } from "./reply";
export type { ReplyToTaskT3RunInput, ReplyToTaskT3RunResult } from "./reply-target";
export { settleProjectT3Thread, updateProjectT3Thread } from "./project-thread-update";
export {
  launchProjectThreadInT3,
  launchIdeaThreadInT3,
  type LaunchProjectThreadInT3Options,
  type LaunchIdeaThreadInT3Options,
} from "./project-thread-launch";
export {
  requestProjectDraft,
  createProjectFromConversation,
  type CreateProjectFromConversationOptions,
} from "./project-draft";
export { sendProjectT3Message, type SendProjectT3MessageOptions } from "./project-thread-message";
export { distillProjectT3Thread, type DistillProjectT3ThreadOptions } from "./project-thread-distill";
export { listProjectT3ThreadsLive, type ListProjectT3ThreadsOptions } from "./project-threads-live";
export {
  readProjectT3ThreadMessages,
  type ReadProjectT3ThreadMessagesOptions,
} from "./project-thread-messages";
export { resolveTaskRunProfileWithSelection } from "./run-profile";
export { createOrgRunProfileRouter, type RunProfileRouterCreation } from "./run-profile-router";
export {
  suggestTaskRunProfile,
  type SuggestTaskRunProfileOptions,
  type SuggestTaskRunProfileResult,
} from "./run-profile-suggest";
export { validateAndSaveOrgRunLevels, type ValidateAndSaveOrgRunLevelsInput } from "./run-levels";
export {
  resolveEffectiveHierarchyMode,
  assertHierarchyMutationAllowed,
  getLegacyHierarchyInventory,
} from "./hierarchy";
export { importExplicitHierarchy } from "./hierarchy-import";
export { FailoverConflictError } from "../../failover/continue";
export { T3ModelSwitchConflictError } from "../runtime";
export {
  loadProjectPlanningContext,
  noopProjectKnowledgeProvider,
  type ProjectKnowledgeProvider,
  type ProjectKnowledgeQueryResult,
} from "../planning-context";
