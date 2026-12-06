import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
  DEFAULT_ORGANISATION_ID,
  defaultRuntimeDeps,
  type Attachment,
  type AttachmentContent,
  type BackupBundle,
  type Checkpoint,
  type Comment,
  type CreateAttachmentInput,
  type CreateCommentInput,
  type CreateProjectInput,
  type CreateTaskInput,
  type CreateWebhookInput,
  type OperationOptions,
  type Project,
  type ProjectBundle,
  type RuntimeDeps,
  type SaveCheckpointInput,
  type StorageProvider,
  type Task,
  type TaskFilter,
  type UpdateProjectInput,
  type UpdateTaskInput,
  type UpdateWebhookInput,
  type Webhook,
  type WebhookFilter,
} from "@bitig/core";
import * as attachments from "./attachments";
import * as bundles from "./backup";
import { InMemoryAttachmentBlobStore, type AttachmentBlobStore } from "./blob-store";
import * as checkpoints from "./checkpoints";
import * as comments from "./comments";
import { toDrizzle, type D1Context } from "./context";
import * as projects from "./projects";
import type * as schema from "./schema";
import * as tasks from "./tasks";
import * as webhooks from "./webhooks";

export type { AttachmentBlobObject, AttachmentBlobStore } from "./blob-store";
export { findWebhookOrgId } from "./webhooks/queries";

export interface D1StorageOptions {
  readonly db: D1Database | DrizzleD1Database<typeof schema>;
  readonly bucket?: AttachmentBlobStore;
  readonly deps?: RuntimeDeps;
  readonly orgId?: string;
}

function toContext(options: D1StorageOptions): D1Context {
  return {
    db: toDrizzle(options.db),
    bucket: options.bucket ?? new InMemoryAttachmentBlobStore(),
    deps: options.deps ?? defaultRuntimeDeps,
    orgId: options.orgId ?? DEFAULT_ORGANISATION_ID,
  };
}

export class D1Storage implements StorageProvider {
  readonly #context: D1Context;

  constructor(
    dbOrOptions: D1Database | DrizzleD1Database<typeof schema> | D1StorageOptions,
    maybeDeps?: RuntimeDeps,
  ) {
    if ("db" in dbOrOptions) {
      this.#context = toContext(dbOrOptions);
    } else {
      this.#context = toContext({ db: dbOrOptions, ...(maybeDeps ? { deps: maybeDeps } : {}) });
    }
  }

  get orgId(): string {
    return this.#context.orgId;
  }

  getProjects(opts?: OperationOptions): Promise<Project[]> {
    return projects.getProjects(this.#context, opts);
  }

  getProject(id: string, opts?: OperationOptions): Promise<Project | null> {
    return projects.getProject(this.#context, id, opts);
  }

  createProject(input: CreateProjectInput, opts?: OperationOptions): Promise<Project> {
    return projects.createProject(this.#context, input, opts);
  }

  updateProject(id: string, patch: UpdateProjectInput, opts?: OperationOptions): Promise<Project> {
    return projects.updateProject(this.#context, { id, patch }, opts);
  }

  deleteProject(id: string, opts?: OperationOptions): Promise<void> {
    return projects.deleteProject(this.#context, id, opts);
  }

  getTasks(filter?: TaskFilter, opts?: OperationOptions): Promise<Task[]> {
    return tasks.getTasks(this.#context, filter, opts);
  }

  getTask(id: string, opts?: OperationOptions): Promise<Task | null> {
    return tasks.getTask(this.#context, id, opts);
  }

  saveTask(input: CreateTaskInput, opts?: OperationOptions): Promise<Task> {
    return tasks.saveTask(this.#context, input, opts);
  }

  updateTask(id: string, patch: UpdateTaskInput, opts?: OperationOptions): Promise<Task> {
    return tasks.updateTask(this.#context, { id, patch }, opts);
  }

  deleteTask(id: string, opts?: OperationOptions): Promise<void> {
    return tasks.deleteTask(this.#context, id, opts);
  }

  completeTask(id: string, opts?: OperationOptions): Promise<Task> {
    return tasks.completeTask(this.#context, id, opts);
  }

  getComments(taskId: string, opts?: OperationOptions): Promise<Comment[]> {
    return comments.getComments(this.#context, taskId, opts);
  }

  getCheckpoints(taskId: string, opts?: OperationOptions): Promise<Checkpoint[]> {
    return checkpoints.getCheckpoints(this.#context, taskId, opts);
  }

  saveCheckpoint(input: SaveCheckpointInput, opts?: OperationOptions): Promise<Checkpoint> {
    return checkpoints.saveCheckpoint(this.#context, input, opts);
  }

  getComment(id: string, opts?: OperationOptions): Promise<Comment | null> {
    return comments.getComment(this.#context, id, opts);
  }

  addComment(input: CreateCommentInput, opts?: OperationOptions): Promise<Comment> {
    return comments.addComment(this.#context, input, opts);
  }

  deleteComment(id: string, opts?: OperationOptions): Promise<void> {
    return comments.deleteComment(this.#context, id, opts);
  }

  getAttachments(taskId: string, opts?: OperationOptions): Promise<Attachment[]> {
    return attachments.getAttachments(this.#context, taskId, opts);
  }

  getAttachment(id: string, opts?: OperationOptions): Promise<AttachmentContent | null> {
    return attachments.getAttachment(this.#context, id, opts);
  }

  addAttachment(input: CreateAttachmentInput, opts?: OperationOptions): Promise<Attachment> {
    return attachments.addAttachment(this.#context, input, opts);
  }

  deleteAttachment(id: string, opts?: OperationOptions): Promise<void> {
    return attachments.deleteAttachment(this.#context, id, opts);
  }

  getWebhooks(filter?: WebhookFilter, opts?: OperationOptions): Promise<Webhook[]> {
    return webhooks.getWebhooks(this.#context, filter, opts);
  }

  getWebhook(id: string, opts?: OperationOptions): Promise<Webhook | null> {
    return webhooks.getWebhook(this.#context, id, opts);
  }

  getWebhookByToken(token: string, opts?: OperationOptions): Promise<Webhook | null> {
    return webhooks.getWebhookByToken(this.#context, token, opts);
  }

  findWebhookOrgId(token: string, opts?: OperationOptions): Promise<string | null> {
    return webhooks.findOwningOrgId(this.#context, token, opts);
  }

  createWebhook(input: CreateWebhookInput, opts?: OperationOptions): Promise<Webhook> {
    return webhooks.createWebhook(this.#context, input, opts);
  }

  updateWebhook(id: string, patch: UpdateWebhookInput, opts?: OperationOptions): Promise<Webhook> {
    return webhooks.updateWebhook(this.#context, { id, patch }, opts);
  }

  deleteWebhook(id: string, opts?: OperationOptions): Promise<void> {
    return webhooks.deleteWebhook(this.#context, id, opts);
  }

  recordWebhookTrigger(id: string, opts?: OperationOptions): Promise<Webhook> {
    return webhooks.recordWebhookTrigger(this.#context, id, opts);
  }

  exportProject(id: string, opts?: OperationOptions): Promise<ProjectBundle> {
    return bundles.exportProject(this.#context, id, opts);
  }

  importProject(bundle: ProjectBundle, opts?: OperationOptions): Promise<Project> {
    return bundles.importProject(this.#context, bundle, opts);
  }

  exportAll(opts?: OperationOptions): Promise<BackupBundle> {
    return bundles.exportAll(this.#context, opts);
  }

  importBackup(backup: BackupBundle, opts?: OperationOptions): Promise<void> {
    return bundles.importBackup(this.#context, backup, opts);
  }
}
