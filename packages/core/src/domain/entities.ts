/**
 * Pure domain rules shared by every storage adapter. Adapters persist the
 * entities these functions return; they never construct entities themselves,
 * so defaults, validation and timestamp rules live in exactly one place.
 */
export type { ActorUserContext } from "./entities/task-activity";
export { buildTask } from "./entities/task-create";
export { applyTaskPatch } from "./entities/task-update";
export { touchTaskEntity, renumberTask, completeTaskEntity } from "./entities/task-state";
export { buildProject, applyProjectPatch, cloneProject, compareProjects, sortProjectsByActivity } from "./entities/projects";
export { buildComment, cloneComment, compareComments } from "./entities/comments";
export { cloneTask, withTaskCommentCount, withTaskAttachmentCount, compareTasks } from "./entities/task-copies";
export { buildWebhook, applyWebhookPatch, recordWebhookTriggerEntity, cloneWebhook, compareWebhooks } from "./entities/webhooks";
