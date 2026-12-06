import { describe, expect, it } from "vitest";
import { NotFoundError } from "../../domain/errors";
import { createProject, UNKNOWN_ID, type ContractContext } from "./context";

export function registerTaskCompletionContract(ctx: ContractContext): void {
  describe("completeTask", () => {
    it("marks a task done", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t" });
      const done = await ctx.storage.completeTask(task.id);
      expect(done.status).toBe("done");
      expect(Date.parse(done.updatedAt)).toBeGreaterThan(Date.parse(task.updatedAt));
      expect(await ctx.storage.getTask(task.id)).toEqual(done);
    });

    it("is idempotent", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t" });
      const done = await ctx.storage.completeTask(task.id);
      expect(await ctx.storage.completeTask(task.id)).toEqual(done);
      expect(await ctx.storage.getTask(task.id)).toEqual(done);
    });

    it("completes archived tasks", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({
        projectId: project.id,
        title: "t",
        status: "archived",
      });
      expect((await ctx.storage.completeTask(task.id)).status).toBe("done");
    });

    it("tracks startedAt, completedAt, and subtask timestamps across status transitions", async () => {
      const project = await createProject(ctx);
      const created = await ctx.storage.saveTask({
        projectId: project.id,
        title: "Timed task",
        checklist: [
          { text: "Step 1", done: false },
          { text: "Step 2", done: false },
        ],
      });
      expect(created).not.toHaveProperty("startedAt");
      expect(created).not.toHaveProperty("completedAt");

      const started = await ctx.storage.updateTask(created.id, { status: "in_progress" });
      expect(started.startedAt).toBe(started.updatedAt);
      expect(started).not.toHaveProperty("completedAt");
      expect(await ctx.storage.getTask(created.id)).toEqual(started);

      const step1Done = await ctx.storage.updateTask(created.id, {
        checklist: [
          { text: "Step 1", done: true },
          { text: "Step 2", done: false },
        ],
      });
      expect(step1Done.checklist?.[0]?.completedAt).toBe(step1Done.updatedAt);
      expect(step1Done.checklist?.[1]).not.toHaveProperty("completedAt");

      const completed = await ctx.storage.completeTask(created.id);
      expect(completed.startedAt).toBe(started.startedAt);
      expect(completed.completedAt).toBe(completed.updatedAt);
      expect(await ctx.storage.getTask(created.id)).toEqual(completed);

      const archived = await ctx.storage.updateTask(created.id, { status: "archived" });
      expect(archived.startedAt).toBe(started.startedAt);
      expect(archived.completedAt).toBe(completed.completedAt);
      expect(await ctx.storage.getTask(created.id)).toEqual(archived);
    });

    it("records LLM actor attribution and chronological activity across task lifecycle", async () => {
      const project = await createProject(ctx);
      const created = await ctx.storage.saveTask(
        {
          projectId: project.id,
          title: "Attributed task",
        },
        { actor: " claude " },
      );
      expect(created.createdBy).toBe("claude");
      expect(created.updatedBy).toBe("claude");
      expect(created).not.toHaveProperty("startedBy");
      expect(created).not.toHaveProperty("completedBy");
      expect(created.activity).toEqual([
        {
          action: "created",
          actor: "claude",
          timestamp: created.createdAt,
          toStatus: "todo",
        },
      ]);

      const started = await ctx.storage.updateTask(
        created.id,
        { status: "in_progress" },
        { actor: "antigravity" },
      );
      expect(started.createdBy).toBe("claude");
      expect(started.startedBy).toBe("antigravity");
      expect(started.updatedBy).toBe("antigravity");
      expect(started).not.toHaveProperty("completedBy");
      expect(started.activity).toEqual([
        ...(created.activity ?? []),
        {
          action: "status_changed",
          actor: "antigravity",
          timestamp: started.updatedAt,
          fromStatus: "todo",
          toStatus: "in_progress",
        },
      ]);
      expect(await ctx.storage.getTask(created.id)).toEqual(started);

      const editedByHuman = await ctx.storage.updateTask(created.id, { title: "Edited by human" });
      expect(editedByHuman.createdBy).toBe("claude");
      expect(editedByHuman.startedBy).toBe("antigravity");
      expect(editedByHuman).not.toHaveProperty("updatedBy");
      expect(editedByHuman.activity).toEqual(started.activity);

      const completed = await ctx.storage.completeTask(created.id, { actor: "claude" });
      expect(completed.createdBy).toBe("claude");
      expect(completed.startedBy).toBe("antigravity");
      expect(completed.completedBy).toBe("claude");
      expect(completed.updatedBy).toBe("claude");
      expect(completed.activity).toEqual([
        ...(started.activity ?? []),
        {
          action: "completed",
          actor: "claude",
          timestamp: completed.updatedAt,
          fromStatus: "in_progress",
          toStatus: "done",
        },
      ]);
      expect(await ctx.storage.getTask(created.id)).toEqual(completed);
    });

    it("throws NotFoundError for a missing task", async () => {
      await expect(ctx.storage.completeTask(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
    });
  });
}
