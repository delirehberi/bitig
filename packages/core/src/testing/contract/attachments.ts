import { describe, expect, it } from "vitest";
import { NotFoundError, StorageError, ValidationError } from "../../domain/errors";
import { AttachmentSchema } from "../../domain/schemas";
import { decodeUtf8, encodeUtf8 } from "../../domain/attachments";
import type { Task } from "../../domain/types";
import { createProject, MALFORMED_ID, UNKNOWN_ID, type ContractContext } from "./context";

export function registerAttachmentsContract(ctx: ContractContext): void {
  describe("attachments", () => {
    async function createTask(title = "t"): Promise<Task> {
      const project = await createProject(ctx);
      return ctx.storage.saveTask({ projectId: project.id, title });
    }

    async function assertUnsupportedIfConfigured(taskId: string): Promise<boolean> {
      if (ctx.harness.supportsAttachments !== false) return false;
      for (const call of [
        () => ctx.storage.getAttachments(taskId),
        () => ctx.storage.getAttachment(UNKNOWN_ID),
        () => ctx.storage.addAttachment({ taskId, name: "note.md", data: "# hi" }),
        () => ctx.storage.deleteAttachment(UNKNOWN_ID),
      ]) {
        const err: unknown = await call().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(StorageError);
        expect((err as StorageError).reason).toBe("unsupported");
      }
      return true;
    }

    it("starts with no attachments, also for an unknown task", async () => {
      const task = await createTask();
      if (await assertUnsupportedIfConfigured(task.id)) return;
      expect(await ctx.storage.getAttachments(task.id)).toEqual([]);
      expect(await ctx.storage.getAttachments(UNKNOWN_ID)).toEqual([]);
      expect(await ctx.storage.getAttachment(UNKNOWN_ID)).toBeNull();
    });

    it("adds text and binary attachments, infers MIME types, lists oldest first, and touches the task", async () => {
      const task = await createTask();
      if (await assertUnsupportedIfConfigured(task.id)) return;
      const mdText = "# Architecture\n\n- Step 1\n- Step 2\n";
      const first = await ctx.storage.addAttachment({
        taskId: task.id,
        name: "  spec.md  ",
        data: mdText,
      });
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const second = await ctx.storage.addAttachment(
        {
          taskId: task.id,
          name: "screen.png",
          mimeType: "image/png",
          data: pngBytes,
        },
        { actor: "claude" },
      );

      expect(first).toMatchObject({
        taskId: task.id,
        name: "spec.md",
        mimeType: "text/markdown",
        size: encodeUtf8(mdText).byteLength,
      });
      expect(first).not.toHaveProperty("createdBy");
      expect(second).toMatchObject({
        taskId: task.id,
        name: "screen.png",
        mimeType: "image/png",
        size: pngBytes.byteLength,
        createdBy: "claude",
      });
      expect(AttachmentSchema.parse(first)).toEqual(first);
      expect(AttachmentSchema.parse(second)).toEqual(second);
      expect(await ctx.storage.getAttachments(task.id)).toEqual([first, second]);

      const firstContent = await ctx.storage.getAttachment(first.id);
      if (firstContent === null) throw new Error("expected first attachment content");
      expect(decodeUtf8(firstContent.data)).toBe(mdText);

      const secondContent = await ctx.storage.getAttachment(second.id);
      expect(secondContent).toEqual({ ...second, data: pngBytes });

      const touched = await ctx.storage.getTask(task.id);
      if (touched === null) throw new Error("task with attachments was not found");
      expect(touched).toMatchObject({
        ...task,
        updatedAt: touched.updatedAt,
        attachmentCount: 2,
        updatedBy: "claude",
      });
      expect(touched.updatedAt > task.updatedAt).toBe(true);
      expect(await ctx.storage.getTasks({ projectId: task.projectId })).toEqual([touched]);
    });

    it("rejects invalid attachment names, MIME types, empty payloads, and missing tasks", async () => {
      const task = await createTask();
      if (await assertUnsupportedIfConfigured(task.id)) return;
      await expect(
        ctx.storage.addAttachment({ taskId: task.id, name: "../evil.md", data: "x" }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.addAttachment({ taskId: task.id, name: "sub/path.md", data: "x" }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.addAttachment({ taskId: task.id, name: "empty.txt", data: "" })).rejects.toBeInstanceOf(
        ValidationError,
      );
      await expect(
        ctx.storage.addAttachment({
          taskId: task.id,
          name: "xss.html",
          mimeType: "text/html",
          data: "<script>alert(1)</script>",
        }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.getAttachments(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.getAttachment(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.addAttachment({ taskId: UNKNOWN_ID, name: "note.md", data: "hello" }),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(await ctx.storage.getAttachments(task.id)).toEqual([]);
    });

    it("deletes one attachment and updates attachmentCount without touching updatedAt", async () => {
      const task = await createTask();
      if (await assertUnsupportedIfConfigured(task.id)) return;
      const gone = await ctx.storage.addAttachment({ taskId: task.id, name: "gone.txt", data: "gone" });
      const kept = await ctx.storage.addAttachment({ taskId: task.id, name: "kept.txt", data: "kept" });
      const touched = await ctx.storage.getTask(task.id);
      if (touched === null) throw new Error("task with attachments was not found");
      const { attachmentCount: initialCount, ...withoutAttachments } = touched;
      expect(initialCount).toBe(2);

      await ctx.storage.deleteAttachment(gone.id);
      expect(await ctx.storage.getAttachment(gone.id)).toBeNull();
      expect(await ctx.storage.getAttachments(task.id)).toEqual([kept]);
      expect(await ctx.storage.getTask(task.id)).toEqual({ ...withoutAttachments, attachmentCount: 1 });

      await ctx.storage.deleteAttachment(kept.id);
      expect(await ctx.storage.getTask(task.id)).toEqual(withoutAttachments);
      await expect(ctx.storage.deleteAttachment(gone.id)).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.storage.deleteAttachment(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.storage.deleteAttachment(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
    });

    it("keeps attachments when a task moves project and deletes them with the task or project", async () => {
      const task = await createTask();
      if (await assertUnsupportedIfConfigured(task.id)) return;
      const moving = await ctx.storage.addAttachment({
        taskId: task.id,
        name: "travels.md",
        data: "travels along",
      });
      const target = await createProject(ctx, "target");
      await ctx.storage.updateTask(task.id, { projectId: target.id });
      expect(await ctx.storage.getAttachments(task.id)).toEqual([moving]);
      const movedContent = await ctx.storage.getAttachment(moving.id);
      if (movedContent === null) throw new Error("expected moved attachment content");
      expect(decodeUtf8(movedContent.data)).toBe("travels along");

      const doomedProject = await createProject(ctx, "doomed");
      const doomedTask = await ctx.storage.saveTask({ projectId: doomedProject.id, title: "doomed" });
      const siblingTask = await ctx.storage.saveTask({ projectId: doomedProject.id, title: "sibling" });
      const doomedAttachment = await ctx.storage.addAttachment({
        taskId: doomedTask.id,
        name: "doomed.txt",
        data: "gone with task",
      });
      const siblingAttachment = await ctx.storage.addAttachment({
        taskId: siblingTask.id,
        name: "sibling.txt",
        data: "gone with project",
      });

      await ctx.storage.deleteTask(doomedTask.id);
      expect(await ctx.storage.getAttachments(doomedTask.id)).toEqual([]);
      expect(await ctx.storage.getAttachment(doomedAttachment.id)).toBeNull();

      await ctx.storage.deleteProject(doomedProject.id);
      expect(await ctx.storage.getAttachments(siblingTask.id)).toEqual([]);
      expect(await ctx.storage.getAttachment(siblingAttachment.id)).toBeNull();
      expect(await ctx.storage.getAttachments(task.id)).toEqual([moving]);
    });
  });
}
