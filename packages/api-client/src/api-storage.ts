import type {
  Attachment,
  AttachmentContent,
  BackupBundle,
  Checkpoint,
  Comment,
  CreateAttachmentInput,
  CreateCommentInput,
  CreateProjectInput,
  CreateTaskInput,
  CreateWebhookInput,
  OperationOptions,
  Project,
  ProjectBundle,
  SaveCheckpointInput,
  StorageProvider,
  Task,
  TaskFilter,
  UpdateFeedbackFormInput,
  UpdateProjectInput,
  UpdateTaskInput,
  UpdateWebhookInput,
  Webhook,
  WebhookFilter,
} from "@bitig/core";
import * as attachments from "./attachments";
import * as bundles from "./backup";
import * as checkpoints from "./checkpoints";
import * as comments from "./comments";
import * as feedbackForms from "./feedback-forms";
import { ApiClient } from "./http";
import * as projects from "./projects";
import * as taskFeedback from "./task-feedback";
import * as tasks from "./tasks";
import type {
  ApiStorageOptions,
  CreateFeedbackFormBody,
  FeedbackFormSummary,
  TaskFeedbackActionResult,
  TaskFeedbackDetail,
  TaskFeedbackMergeResult,
} from "./types";
import * as webhooks from "./webhooks";

export type {
  CreateFeedbackFormBody,
  FeedbackFormSummary,
  TaskFeedbackActionResult,
  TaskFeedbackDetail,
} from "./types";

/** The feedback-task calls the dashboard makes outside the `StorageProvider` contract. */
export type TaskFeedbackClient = Pick<
  ApiStorage,
  "getTaskFeedback" | "mergeTaskFeedback" | "rejectTaskFeedback" | "markTaskFeedbackSpam"
>;

export class ApiStorage implements StorageProvider {
  readonly #client: ApiClient;

  constructor(options: ApiStorageOptions = {}) {
    this.#client = new ApiClient(options);
  }

  /** Lists a project's feedback forms with their pending counts (viewers and above). */
  listFeedbackForms(projectId: string, opts?: OperationOptions): Promise<FeedbackFormSummary[]> {
    return feedbackForms.listFeedbackForms(this.#client, projectId, opts);
  }

  /** Creates a feedback form in a project (editors and above). */
  createFeedbackForm(
    projectId: string,
    input: CreateFeedbackFormBody,
    opts?: OperationOptions,
  ): Promise<FeedbackFormSummary> {
    return feedbackForms.createFeedbackForm(this.#client, { projectId, input }, opts);
  }

  /** Applies a partial update to a feedback form (editors and above). */
  updateFeedbackForm(
    formId: string,
    patch: UpdateFeedbackFormInput,
    opts?: OperationOptions,
  ): Promise<FeedbackFormSummary> {
    return feedbackForms.updateFeedbackForm(this.#client, { formId, patch }, opts);
  }

  /** Deletes a feedback form and its entries (editors and above). */
  deleteFeedbackForm(formId: string, opts?: OperationOptions): Promise<void> {
    return feedbackForms.deleteFeedbackForm(this.#client, formId, opts);
  }

  /** Replaces a form's public id, which invalidates the old link and embeds (editors and above). */
  rotateFeedbackFormPublicId(formId: string, opts?: OperationOptions): Promise<FeedbackFormSummary> {
    return feedbackForms.rotateFeedbackFormPublicId(this.#client, formId, opts);
  }

  /** Loads the feedback entry behind a feedback task, with its form and submitter (viewers and above). */
  getTaskFeedback(taskId: string, opts?: OperationOptions): Promise<TaskFeedbackDetail> {
    return taskFeedback.getTaskFeedback(this.#client, taskId, opts);
  }

  /** Appends a feedback task's submission to `targetTaskId` as a comment and removes the feedback task (editors and above). */
  mergeTaskFeedback(taskId: string, targetTaskId: string, opts?: OperationOptions): Promise<TaskFeedbackMergeResult> {
    return taskFeedback.mergeTaskFeedback(this.#client, { taskId, targetTaskId }, opts);
  }

  /** Rejects a feedback task: the entry is kept as rejected and the task is removed (editors and above). */
  rejectTaskFeedback(taskId: string, opts?: OperationOptions): Promise<TaskFeedbackActionResult> {
    return taskFeedback.postTaskFeedbackAction(this.#client, { taskId, action: "reject" }, opts);
  }

  /** Marks a feedback task as spam, blocks its submitter's IP hash, and removes the task (editors and above). */
  markTaskFeedbackSpam(taskId: string, opts?: OperationOptions): Promise<TaskFeedbackActionResult> {
    return taskFeedback.postTaskFeedbackAction(this.#client, { taskId, action: "spam" }, opts);
  }

  getProjects(opts?: OperationOptions): Promise<Project[]> {
    return projects.getProjects(this.#client, opts);
  }

  getProject(id: string, opts?: OperationOptions): Promise<Project | null> {
    return projects.getProject(this.#client, id, opts);
  }

  createProject(input: CreateProjectInput, opts?: OperationOptions): Promise<Project> {
    return projects.createProject(this.#client, input, opts);
  }

  updateProject(id: string, patch: UpdateProjectInput, opts?: OperationOptions): Promise<Project> {
    return projects.updateProject(this.#client, { id, patch }, opts);
  }

  deleteProject(id: string, opts?: OperationOptions): Promise<void> {
    return projects.deleteProject(this.#client, id, opts);
  }

  getTasks(filter?: TaskFilter, opts?: OperationOptions): Promise<Task[]> {
    return tasks.getTasks(this.#client, filter, opts);
  }

  getTask(id: string, opts?: OperationOptions): Promise<Task | null> {
    return tasks.getTask(this.#client, id, opts);
  }

  saveTask(input: CreateTaskInput, opts?: OperationOptions): Promise<Task> {
    return tasks.saveTask(this.#client, input, opts);
  }

  updateTask(id: string, patch: UpdateTaskInput, opts?: OperationOptions): Promise<Task> {
    return tasks.updateTask(this.#client, { id, patch }, opts);
  }

  deleteTask(id: string, opts?: OperationOptions): Promise<void> {
    return tasks.deleteTask(this.#client, id, opts);
  }

  completeTask(id: string, opts?: OperationOptions): Promise<Task> {
    return tasks.completeTask(this.#client, id, opts);
  }

  getComments(taskId: string, opts?: OperationOptions): Promise<Comment[]> {
    return comments.getComments(this.#client, taskId, opts);
  }

  getCheckpoints(taskId: string, opts?: OperationOptions): Promise<Checkpoint[]> {
    return checkpoints.getCheckpoints(this.#client, taskId, opts);
  }

  saveCheckpoint(input: SaveCheckpointInput, opts?: OperationOptions): Promise<Checkpoint> {
    return checkpoints.saveCheckpoint(this.#client, input, opts);
  }

  addComment(input: CreateCommentInput, opts?: OperationOptions): Promise<Comment> {
    return comments.addComment(this.#client, input, opts);
  }

  deleteComment(id: string, opts?: OperationOptions): Promise<void> {
    return comments.deleteComment(this.#client, id, opts);
  }

  getAttachments(taskId: string, opts?: OperationOptions): Promise<Attachment[]> {
    return attachments.getAttachments(this.#client, taskId, opts);
  }

  getAttachment(id: string, opts?: OperationOptions): Promise<AttachmentContent | null> {
    return attachments.getAttachment(this.#client, id, opts);
  }

  addAttachment(input: CreateAttachmentInput, opts?: OperationOptions): Promise<Attachment> {
    return attachments.addAttachment(this.#client, input, opts);
  }

  deleteAttachment(id: string, opts?: OperationOptions): Promise<void> {
    return attachments.deleteAttachment(this.#client, id, opts);
  }

  getWebhooks(filter?: WebhookFilter, opts?: OperationOptions): Promise<Webhook[]> {
    return webhooks.getWebhooks(this.#client, filter, opts);
  }

  getWebhook(id: string, opts?: OperationOptions): Promise<Webhook | null> {
    return webhooks.getWebhook(this.#client, id, opts);
  }

  getWebhookByToken(token: string, opts?: OperationOptions): Promise<Webhook | null> {
    return webhooks.getWebhookByToken(this.#client, token, opts);
  }

  createWebhook(input: CreateWebhookInput, opts?: OperationOptions): Promise<Webhook> {
    return webhooks.createWebhook(this.#client, input, opts);
  }

  updateWebhook(id: string, patch: UpdateWebhookInput, opts?: OperationOptions): Promise<Webhook> {
    return webhooks.updateWebhook(this.#client, { id, patch }, opts);
  }

  deleteWebhook(id: string, opts?: OperationOptions): Promise<void> {
    return webhooks.deleteWebhook(this.#client, id, opts);
  }

  recordWebhookTrigger(id: string, opts?: OperationOptions): Promise<Webhook> {
    return webhooks.recordWebhookTrigger(this.#client, id, opts);
  }

  exportProject(id: string, opts?: OperationOptions): Promise<ProjectBundle> {
    return bundles.exportProject(this.#client, id, opts);
  }

  importProject(bundle: ProjectBundle, opts?: OperationOptions): Promise<Project> {
    return bundles.importProject(this.#client, bundle, opts);
  }

  exportAll(opts?: OperationOptions): Promise<BackupBundle> {
    return bundles.exportAll(this.#client, opts);
  }

  importBackup(backup: BackupBundle, opts?: OperationOptions): Promise<void> {
    return bundles.importBackup(this.#client, backup, opts);
  }
}
