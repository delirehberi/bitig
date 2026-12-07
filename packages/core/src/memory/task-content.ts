import {
  assertTaskAttachmentQuota,
  buildAttachment,
  cloneAttachmentContent,
  stripAttachmentData,
} from "../domain/attachments";
import { buildCheckpoint, compareCheckpoints } from "../domain/checkpoints";
import { buildComment, cloneComment, touchTaskEntity } from "../domain/entities";
import { NotFoundError, parseOrThrow } from "../domain/errors";
import { CheckpointSchema, IdSchema, SaveCheckpointInputSchema } from "../domain/schemas";
import type {
  Attachment,
  AttachmentContent,
  Checkpoint,
  Comment,
  CreateAttachmentInput,
  CreateCommentInput,
  SaveCheckpointInput,
} from "../domain/types";
import type { OperationOptions } from "../storage/provider";
import { parseId, run } from "./state";
import { MemoryWebhooks } from "./webhooks";

/** Checkpoints, comments and attachments: the records that hang off a task. */
export class MemoryTaskContent extends MemoryWebhooks {
  getCheckpoints(taskId: string, opts?: OperationOptions): Promise<Checkpoint[]> {
    return run(opts?.signal, () => {
      const id = parseId(taskId, "getCheckpoints");
      return [...this.checkpoints.values()]
        .filter((checkpoint) => checkpoint.taskId === id)
        .sort(compareCheckpoints)
        .map((checkpoint) => CheckpointSchema.parse(checkpoint));
    });
  }

  saveCheckpoint(input: SaveCheckpointInput, opts?: OperationOptions): Promise<Checkpoint> {
    return run(opts?.signal, () => {
      const parsed = parseOrThrow(SaveCheckpointInputSchema, input, "saveCheckpoint");
      this.requireTask(parsed.taskId);
      const key = `${parsed.taskId}:${String(parsed.stepIndex)}`;
      const checkpoint = buildCheckpoint(parsed, this.deps, this.checkpoints.get(key), opts?.actor);
      this.checkpoints.set(key, checkpoint);
      return CheckpointSchema.parse(checkpoint);
    });
  }

  getComments(taskId: string, opts?: OperationOptions): Promise<Comment[]> {
    return run(opts?.signal, () => {
      const validTaskId = parseId(taskId, "getComments");
      return this.commentsOf([validTaskId]).map(cloneComment);
    });
  }

  getComment(id: string, opts?: OperationOptions): Promise<Comment | null> {
    return run(opts?.signal, () => {
      const parsed = IdSchema.safeParse(id);
      if (!parsed.success) return null;
      const comment = this.comments.get(parsed.data);
      return comment === undefined ? null : cloneComment(comment);
    });
  }

  addComment(input: CreateCommentInput, opts?: OperationOptions): Promise<Comment> {
    return run(opts?.signal, () => {
      const enrichedInput: CreateCommentInput = {
        ...input,
        ...(opts?.userId !== undefined && input.authorId === undefined ? { authorId: opts.userId } : {}),
        ...(opts?.userAvatarUrl !== undefined && input.authorAvatarUrl === undefined
          ? { authorAvatarUrl: opts.userAvatarUrl }
          : {}),
      };
      const comment = buildComment(enrichedInput, this.deps);
      const task = this.requireTask(comment.taskId);
      const touched = touchTaskEntity(
        task,
        this.deps.clock(),
        opts?.actor,
        opts ? { userId: opts.userId, userAvatarUrl: opts.userAvatarUrl } : undefined,
      );
      this.comments.set(comment.id, comment);
      this.tasks.set(touched.id, touched);
      return cloneComment(comment);
    });
  }

  deleteComment(id: string, opts?: OperationOptions): Promise<void> {
    return run(opts?.signal, () => {
      const validId = parseId(id, "deleteComment");
      if (!this.comments.delete(validId)) throw new NotFoundError("comment", validId);
    });
  }

  getAttachments(taskId: string, opts?: OperationOptions): Promise<Attachment[]> {
    return run(opts?.signal, () => {
      const validTaskId = parseId(taskId, "getAttachments");
      return this.attachmentsOf([validTaskId]).map(stripAttachmentData);
    });
  }

  getAttachment(id: string, opts?: OperationOptions): Promise<AttachmentContent | null> {
    return run(opts?.signal, () => {
      const validId = parseId(id, "getAttachment");
      const attachment = this.attachments.get(validId);
      return attachment === undefined ? null : cloneAttachmentContent(attachment);
    });
  }

  addAttachment(input: CreateAttachmentInput, opts?: OperationOptions): Promise<Attachment> {
    return run(opts?.signal, () => {
      const attachment = buildAttachment(input, this.deps, opts?.actor);
      const task = this.requireTask(attachment.taskId);
      assertTaskAttachmentQuota(this.attachmentsOf([task.id]), attachment.size, "addAttachment");
      const touched = touchTaskEntity(
        task,
        this.deps.clock(),
        opts?.actor,
        opts ? { userId: opts.userId, userAvatarUrl: opts.userAvatarUrl } : undefined,
      );
      this.attachments.set(attachment.id, attachment);
      this.tasks.set(touched.id, touched);
      return stripAttachmentData(attachment);
    });
  }

  deleteAttachment(id: string, opts?: OperationOptions): Promise<void> {
    return run(opts?.signal, () => {
      const validId = parseId(id, "deleteAttachment");
      if (!this.attachments.delete(validId)) throw new NotFoundError("attachment", validId);
    });
  }
}
