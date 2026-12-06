import { describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "../../domain/errors";
import { CommentSchema } from "../../domain/schemas";
import type { Task } from "../../domain/types";
import { createProject, MALFORMED_ID, UNKNOWN_ID, type ContractContext } from "./context";

export function registerCommentsContract(ctx: ContractContext): void {
  describe("comments", () => {
    async function createTask(title = "t"): Promise<Task> {
      const project = await createProject(ctx);
      return ctx.storage.saveTask({ projectId: project.id, title });
    }

    it("starts with no comments, also for an unknown task", async () => {
      const task = await createTask();
      expect(await ctx.storage.getComments(task.id)).toEqual([]);
      expect(await ctx.storage.getComments(UNKNOWN_ID)).toEqual([]);
    });

    it("adds comments with defaults, lists them oldest first and touches the task", async () => {
      const task = await createTask();
      const first = await ctx.storage.addComment({ taskId: task.id, body: "  Which API key?  " });
      const second = await ctx.storage.addComment(
        {
          taskId: task.id,
          body: "Use the **staging** key.\n\n- one\n- two",
          authorType: "agent",
          author: " claude ",
        },
        { actor: "claude" },
      );
      expect(first).toMatchObject({ taskId: task.id, body: "Which API key?", authorType: "human" });
      expect(first).not.toHaveProperty("author");
      expect(second).toMatchObject({ authorType: "agent", author: "claude" });
      expect(CommentSchema.parse(first)).toEqual(first);
      expect(CommentSchema.parse(second)).toEqual(second);
      expect(await ctx.storage.getComments(task.id)).toEqual([first, second]);
      const touched = await ctx.storage.getTask(task.id);
      if (touched === null) throw new Error("commented task was not found");
      expect(touched).toMatchObject({
        ...task,
        updatedAt: touched.updatedAt,
        commentCount: 2,
        updatedBy: "claude",
      });
      expect(touched.activity?.at(-1)).toEqual({
        action: "updated",
        actor: "claude",
        timestamp: touched.updatedAt,
      });
      expect(touched.updatedAt > task.updatedAt).toBe(true);
      expect(await ctx.storage.getTasks({ projectId: task.projectId })).toEqual([touched]);
    });

    it("keeps each task's comments apart", async () => {
      const a = await createTask("a");
      const b = await createTask("b");
      const onA = await ctx.storage.addComment({ taskId: a.id, body: "on a" });
      const onB = await ctx.storage.addComment({ taskId: b.id, body: "on b" });
      expect(await ctx.storage.getComments(a.id)).toEqual([onA]);
      expect(await ctx.storage.getComments(b.id)).toEqual([onB]);
    });

    it("rejects invalid comments and comments on a missing task", async () => {
      const task = await createTask();
      await expect(ctx.storage.addComment({ taskId: task.id, body: "   " })).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.addComment({ taskId: task.id, body: "x", authorType: "robot" } as never),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.addComment({ taskId: MALFORMED_ID, body: "x" })).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.getComments(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.addComment({ taskId: UNKNOWN_ID, body: "x" })).rejects.toBeInstanceOf(NotFoundError);
      expect(await ctx.storage.getComments(task.id)).toEqual([]);
    });

    it("deletes one comment", async () => {
      const task = await createTask();
      const gone = await ctx.storage.addComment({ taskId: task.id, body: "gone" });
      const kept = await ctx.storage.addComment({ taskId: task.id, body: "kept" });
      const touched = await ctx.storage.getTask(task.id);
      if (touched === null) throw new Error("commented task was not found");
      const { commentCount: initialCommentCount, ...touchedWithoutComments } = touched;
      expect(initialCommentCount).toBe(2);
      await ctx.storage.deleteComment(gone.id);
      expect(await ctx.storage.getComments(task.id)).toEqual([kept]);
      expect(await ctx.storage.getTask(task.id)).toEqual({ ...touchedWithoutComments, commentCount: 1 });
      await ctx.storage.deleteComment(kept.id);
      expect(await ctx.storage.getTask(task.id)).toEqual(touchedWithoutComments);
      await expect(ctx.storage.deleteComment(gone.id)).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.storage.deleteComment(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.storage.deleteComment(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
    });

    it("keeps comments on a task moved to another project", async () => {
      const task = await createTask();
      const comment = await ctx.storage.addComment({ taskId: task.id, body: "travels along" });
      const target = await createProject(ctx, "target");
      await ctx.storage.updateTask(task.id, { projectId: target.id });
      expect(await ctx.storage.getComments(task.id)).toEqual([comment]);
    });

    it("deletes a task's comments with the task and a project's with the project", async () => {
      const project = await createProject(ctx, "doomed");
      const doomed = await ctx.storage.saveTask({ projectId: project.id, title: "doomed" });
      const sibling = await ctx.storage.saveTask({ projectId: project.id, title: "sibling" });
      const survivor = await createTask("survivor");
      const doomedComment = await ctx.storage.addComment({ taskId: doomed.id, body: "gone with the task" });
      await ctx.storage.addComment({ taskId: sibling.id, body: "gone with the project" });
      const kept = await ctx.storage.addComment({ taskId: survivor.id, body: "kept" });

      await ctx.storage.deleteTask(doomed.id);
      expect(await ctx.storage.getComments(doomed.id)).toEqual([]);
      await expect(ctx.storage.deleteComment(doomedComment.id)).rejects.toBeInstanceOf(NotFoundError);

      await ctx.storage.deleteProject(project.id);
      expect(await ctx.storage.getComments(sibling.id)).toEqual([]);
      expect(await ctx.storage.getComments(survivor.id)).toEqual([kept]);
    });

    it("returns copies that cannot mutate stored state", async () => {
      const task = await createTask();
      const comment = await ctx.storage.addComment({ taskId: task.id, body: "original" });
      const snapshot = { ...comment };
      comment.body = "mutated";
      const listed = await ctx.storage.getComments(task.id);
      if (listed[0]) listed[0].body = "mutated";
      expect(await ctx.storage.getComments(task.id)).toEqual([snapshot]);
    });
  });
}
