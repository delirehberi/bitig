import { compareAttachments } from "../domain/attachments";
import { compareComments, withTaskAttachmentCount, withTaskCommentCount } from "../domain/entities";
import { withoutDependencies } from "../domain/dependencies";
import { NotFoundError, parseOrThrow } from "../domain/errors";
import { IdSchema } from "../domain/schemas";
import type { AttachmentContent, Checkpoint, Comment, Project, Task, Webhook } from "../domain/types";
import { defaultRuntimeDeps, type RuntimeDeps } from "../runtime/ids";
import { throwIfAborted, type AbortSignalLike } from "../storage/abort";

/**
 * Runs a synchronous operation as a promise. Abort checks and every thrown
 * domain error surface as rejections, matching asynchronous adapters.
 */
export function run<T>(signal: AbortSignalLike | undefined, operation: () => T): Promise<T> {
  return new Promise<T>((resolve) => {
    throwIfAborted(signal);
    resolve(operation());
  });
}

export function parseId(id: string, context: string): string {
  return parseOrThrow(IdSchema, id, context);
}

/** The maps behind `InMemoryStorage` and the lookups every entity area shares. */
export class MemoryState {
  protected readonly projects = new Map<string, Project>();
  protected readonly tasks = new Map<string, Task>();
  protected readonly comments = new Map<string, Comment>();
  protected readonly attachments = new Map<string, AttachmentContent>();
  protected readonly checkpoints = new Map<string, Checkpoint>();
  protected readonly webhooks = new Map<string, Webhook>();
  protected readonly deps: RuntimeDeps;

  constructor(deps: RuntimeDeps = defaultRuntimeDeps) {
    this.deps = deps;
  }

  /** Keys of every project except `exceptId`. */
  protected keys(exceptId?: string): string[] {
    return [...this.projects.values()].flatMap((p) => (p.key === undefined || p.id === exceptId ? [] : [p.key]));
  }

  protected tasksOf(projectId: string): Task[] {
    return [...this.tasks.values()].filter((t) => t.projectId === projectId);
  }

  /** Comments on any of `taskIds`, oldest first. */
  protected commentsOf(taskIds: readonly string[]): Comment[] {
    const ids = new Set(taskIds);
    return [...this.comments.values()].filter((c) => ids.has(c.taskId)).sort(compareComments);
  }

  /** Attachments on any of `taskIds`, oldest first. */
  protected attachmentsOf(taskIds: readonly string[]): AttachmentContent[] {
    const ids = new Set(taskIds);
    return [...this.attachments.values()].filter((a) => ids.has(a.taskId)).sort(compareAttachments);
  }

  protected withTaskCounts(task: Task): Task {
    let commentCount = 0;
    for (const comment of this.comments.values()) {
      if (comment.taskId === task.id) commentCount++;
    }
    let attachmentCount = 0;
    for (const attachment of this.attachments.values()) {
      if (attachment.taskId === task.id) attachmentCount++;
    }
    return withTaskAttachmentCount(withTaskCommentCount(task, commentCount), attachmentCount);
  }

  protected deleteTaskAndChildren(taskId: string): void {
    this.tasks.delete(taskId);
    for (const [key, checkpoint] of this.checkpoints) {
      if (checkpoint.taskId === taskId) this.checkpoints.delete(key);
    }
    for (const comment of [...this.comments.values()]) {
      if (comment.taskId === taskId) this.comments.delete(comment.id);
    }
    for (const attachment of [...this.attachments.values()]) {
      if (attachment.taskId === taskId) this.attachments.delete(attachment.id);
    }
  }

  /** Removes `removedIds` from every remaining task's `dependsOn`. */
  protected dropDependencies(removedIds: ReadonlySet<string>): void {
    for (const task of this.tasks.values()) {
      const next = withoutDependencies(task, removedIds);
      if (next !== undefined) this.tasks.set(next.id, next);
    }
  }

  protected requireProject(id: string): Project {
    const project = this.projects.get(id);
    if (project === undefined) throw new NotFoundError("project", id);
    return project;
  }

  protected requireTask(id: string): Task {
    const task = this.tasks.get(id);
    if (task === undefined) throw new NotFoundError("task", id);
    return task;
  }

  protected requireWebhook(id: string): Webhook {
    const webhook = this.webhooks.get(id);
    if (webhook === undefined) throw new NotFoundError("webhook", id);
    return webhook;
  }
}
