/**
 * @bitig/core — domain types and the StorageProvider contract.
 *
 * Environment-neutral: no Node, DOM or Workers APIs, so it can be bundled into
 * the Worker, the browser app and the CLI alike. The contract test suite lives
 * in the separate `@bitig/core/testing` entry point so vitest never reaches
 * production bundles.
 */

import { HIERARCHY_MODES } from "./domain/constants";
import type { HierarchyMode } from "./domain/types";

export const STORAGE_MODES = ["local", "cloudflare"] as const;

export type StorageMode = (typeof STORAGE_MODES)[number];

export function isStorageMode(value: unknown): value is StorageMode {
  return typeof value === "string" && (STORAGE_MODES as readonly string[]).includes(value);
}

export function isHierarchyMode(value: unknown): value is HierarchyMode {
  return typeof value === "string" && (HIERARCHY_MODES as readonly string[]).includes(value);
}

export * from "./domain/constants";
export * from "./domain/schemas";
export * from "./domain/t3";
export * from "./domain/project-proposal";
export * from "./domain/agent-runtime";
export * from "./domain/run-failure";
export * from "./domain/run-end-reason";
export * from "./domain/provider-failover";
export * from "./domain/model-level-rules";
export * from "./domain/model-level-grid";
export * from "./domain/run-profile";
export * from "./domain/umbrella";
export * from "./domain/host-folder";
export * from "./domain/realtime";
export * from "./domain/run-stuck";
export * from "./domain/work-stall";
export * from "./domain/run-milestone";
export * from "./domain/run-notifications";
export * from "./domain/notifications";
export * from "./domain/approval-gates";
export * from "./domain/run-log";
export * from "./domain/mcp-tokens";
export * from "./domain/users";
export * from "./domain/organisations";
export * from "./domain/permissions";
export * from "./domain/feedback";
export * from "./domain/org-roles";
export * from "./domain/org-roles-tools";
export * from "./domain/role-routing";
export * from "./domain/role-transitions";
export * from "./domain/run-prompt";
export * from "./domain/task-handoff";
export * from "./domain/project-memory";
export * from "./domain/project-memory-search";
export * from "./domain/project-brief";
export * from "./domain/memory-curation";
export * from "./domain/role-template-seeds";
export type * from "./domain/types";
export { buildCheckpoint, compareCheckpoints, buildExecutionContext } from "./domain/checkpoints";
export { selectProjectWork, buildProjectWorkContext } from "./domain/project-work";
export type { ProjectWorkSummary, ProjectWorkContext } from "./domain/project-work";
export {
  appendAttachmentsToCommentBody,
  assertTaskAttachmentQuota,
  buildAttachment,
  cloneAttachment,
  cloneAttachmentContent,
  compareAttachments,
  decodeBase64,
  decodeUtf8,
  encodeBase64,
  encodeUtf8,
  extractCommentAttachmentReferences,
  formatCommentAttachmentContext as formatT3CommentAttachmentContext,
  inferAttachmentMimeType,
  isImageAttachmentMimeType,
  isMarkdownAttachment,
  isTextAttachmentMimeType,
  loadLaunchPromptAttachments,
  normalizeAttachmentMimeType,
  stripAttachmentData,
} from "./domain/attachments";
export type { T3CommentAttachmentInfo } from "./domain/attachments";
export {
  BitigError,
  NotFoundError,
  ProjectBusyError,
  StorageError,
  ValidationError,
  isBitigError,
  parseOrThrow,
} from "./domain/errors";
export type { EntityKind } from "./domain/errors";
export {
  applyProjectPatch,
  applyTaskPatch,
  touchTaskEntity,
  applyWebhookPatch,
  buildComment,
  buildProject,
  buildTask,
  buildWebhook,
  cloneComment,
  cloneProject,
  cloneTask,
  cloneWebhook,
  compareComments,
  compareProjects,
  compareTasks,
  compareWebhooks,
  completeTaskEntity,
  recordWebhookTriggerEntity,
  renumberTask,
  sortProjectsByActivity,
  withTaskAttachmentCount,
  withTaskCommentCount,
} from "./domain/entities";
export { classifyWebhookPayload, extractTaskFromWebhookPayload, resolveJsonPath } from "./domain/webhooks";
export { resolveSentryTasks } from "./domain/webhook-resolution";
export {
  backfillTicketCodes,
  deriveProjectKey,
  findTaskByCode,
  formatTaskCode,
  nextTaskNumber,
  parseTaskCode,
  resolveProjectRef,
  resolveTaskRef,
  resolveTaskRefs,
  taskCode,
  withTaskCodes,
} from "./domain/ticket-codes";
export type { TaskWithCode } from "./domain/ticket-codes";
export { extractTaskMentions } from "./domain/mentions";
export { MAX_WORK_QUEUE_ITEMS, parseWorkQueuePrompt } from "./domain/work-queue-parse";
export type {
  WorkQueueItem,
  WorkQueueParseResult,
  WorkQueueProjectRef,
  WorkQueueUnknownKey,
} from "./domain/work-queue-parse";
export * from "./domain/work-queue";
export * from "./domain/work-queue-plan";
export { buildMentionIndex, dependencyLinks, hierarchyLinks, resolveParentLink } from "./domain/task-links";
export type { MentionIndex } from "./domain/task-links";
export { assertTaskContainment, assertTaskDeletable, assertTaskProjectMoveAllowed } from "./domain/containment";
export type { ContainmentNode } from "./domain/containment";
export {
  assertTaskDependencies,
  blockingTasks,
  hasNewDependencies,
  isTaskBlocked,
  isTaskFinished,
  withoutDependencies,
} from "./domain/dependencies";
export {
  blockedByFromError,
  blockedTaskError,
  checkNewTaskStatus,
  checkStatusChange,
  findBlockingTasks,
} from "./domain/status-gate";
export type { DependencyNode } from "./domain/dependencies";
export {
  blockingTasksWithSync,
  crossUmbrellaDependsWarning,
  dependencyBlockerLabel,
  isCrossUmbrellaBranchDependency,
} from "./domain/cross-umbrella-deps";
export type { UmbrellaSyncFact } from "./domain/cross-umbrella-deps";
export type { DependencyLinks, HierarchyLinks, TaskLinks, TaskLinkSummary } from "./domain/task-links";
export {
  addChecklistItem,
  checklistProgress,
  currentChecklistStep,
  moveChecklistItem,
  removeChecklistItem,
  renameChecklistItem,
  setChecklistItemDone,
  setChecklistItemStatus,
  startChecklistItem,
} from "./domain/checklist";
export type { ChecklistProgress } from "./domain/checklist";
export {
  aggregateTimeByProject,
  aggregateTimeByProjectAndWeek,
  exportTimeSpentCsv,
  formatDuration,
  getSubtaskTimings,
  getTaskTiming,
} from "./domain/time-tracking";
export type { TimeCsvExportMode } from "./domain/time-tracking";
export { whereYouLeftOff, whileYouWereAway } from "./domain/where-you-left-off";
export type { WhileAwayGroup, WhileAwayOutcome, WhileYouWereAway } from "./domain/where-you-left-off";
export { defaultIdGenerator, defaultRuntimeDeps, toTimestamp } from "./runtime/ids";
export type { IdGenerator, RuntimeDeps } from "./runtime/ids";
export { throwIfAborted } from "./storage/abort";
export type { AbortSignalLike } from "./storage/abort";
export type { OperationOptions, StorageProvider } from "./storage/provider";
export { InMemoryStorage } from "./memory/memory-storage";
export { RunControlInputSchema, RUN_CONTROL_TEXT_MAX, runPauseLabel, type RunControlInput } from "./domain/run-control";
