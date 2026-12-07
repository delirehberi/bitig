import { describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "../../domain/errors";
import { TaskSchema } from "../../domain/schemas";
import { createProject, MALFORMED_ID, UNKNOWN_ID, type ContractContext } from "./context";

export function registerTasksContract(ctx: ContractContext): void {
  describe("tasks", () => {
    it("starts empty", async () => {
      expect(await ctx.storage.getTasks()).toEqual([]);
      expect(await ctx.storage.getTask(UNKNOWN_ID)).toBeNull();
    });

    it("creates a task with defaults and reads it back", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "Write tests" });
      expect(task).toMatchObject({
        projectId: project.id,
        title: "Write tests",
        description: "",
        status: "todo",
        isPublic: false,
      });
      expect(task).not.toHaveProperty("dueDate");
      expect(task).not.toHaveProperty("priority");
      expect(task).not.toHaveProperty("labels");
      expect(task).not.toHaveProperty("order");
      expect(task).not.toHaveProperty("checklist");
      expect(task).not.toHaveProperty("needsHuman");
      expect(task).not.toHaveProperty("pendingApproval");
      expect(task).not.toHaveProperty("dependsOn");
      expect(TaskSchema.parse(task)).toEqual(task);
      expect(await ctx.storage.getTask(task.id)).toEqual(task);
    });

    it("round-trips every optional field", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({
        projectId: project.id,
        title: "Full",
        description: "Body",
        status: "in_progress",
        isPublic: true,
        dueDate: "2026-12-31",
        priority: "trivial",
        labels: ["a", "b"],
        order: 1.5,
        checklist: [
          { text: "First", done: true },
          { text: "Second", done: false },
        ],
        needsHuman: "Pick a pricing tier",
        pendingApproval: true,
        runNotificationLevel: "milestones",
      });
      expect(await ctx.storage.getTask(task.id)).toEqual(task);
      expect(task).toMatchObject({
        dueDate: "2026-12-31",
        priority: "trivial",
        labels: ["a", "b"],
        order: 1.5,
        checklist: [
          { text: "First", done: true },
          { text: "Second", done: false },
        ],
        needsHuman: "Pick a pricing tier",
        pendingApproval: true,
        runNotificationLevel: "milestones",
        isPublic: true,
        status: "in_progress",
      });
    });

    it("persists and clears task runNotificationLevel", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({
        projectId: project.id,
        title: "Notify",
        runNotificationLevel: "silent",
      });
      expect(task.runNotificationLevel).toBe("silent");
      expect(await ctx.storage.getTask(task.id)).toEqual(task);

      const updated = await ctx.storage.updateTask(task.id, { runNotificationLevel: "milestones" });
      expect(updated.runNotificationLevel).toBe("milestones");
      expect(await ctx.storage.getTask(task.id)).toEqual(updated);

      const cleared = await ctx.storage.updateTask(task.id, { runNotificationLevel: null });
      expect(cleared).not.toHaveProperty("runNotificationLevel");
      expect(await ctx.storage.getTask(task.id)).toEqual(cleared);
    });

    it("requires an existing project", async () => {
      await expect(ctx.storage.saveTask({ projectId: UNKNOWN_ID, title: "t" })).rejects.toBeInstanceOf(NotFoundError);
      expect(await ctx.storage.getTasks()).toEqual([]);
    });

    it("rejects invalid task input", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t" });
      await expect(ctx.storage.saveTask({ projectId: project.id, title: " " })).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.saveTask({ projectId: project.id, title: "t", dueDate: "2026-02-30" }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.updateTask(task.id, {})).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.updateTask(task.id, { title: null } as never)).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.getTask(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.getTasks({ projectId: MALFORMED_ID })).rejects.toBeInstanceOf(ValidationError);
      expect(await ctx.storage.getTasks()).toEqual([task]);
    });

    it.each(["todo", "in_progress", "done", "archived"] as const)(
      "persists moving %s back to Backlog and approving again",
      async (status) => {
        const project = await createProject(ctx);
        const blocker = await ctx.storage.saveTask({ projectId: project.id, title: "Dependency" });
        const task = await ctx.storage.saveTask({ projectId: project.id, title: "Return to Backlog", status });
        const updated = await ctx.storage.updateTask(task.id, {
          pendingApproval: true,
          order: 4,
          dependsOn: [blocker.id],
        });
        expect(updated).toMatchObject({ status: "todo", pendingApproval: true, order: 4, dependsOn: [blocker.id] });
        expect(updated).not.toHaveProperty("startedAt");
        expect(updated).not.toHaveProperty("completedAt");
        expect(await ctx.storage.getTask(task.id)).toEqual(updated);
        expect(
          (await ctx.storage.getTasks({ projectId: project.id })).find((candidate) => candidate.id === task.id),
        ).toEqual(updated);
        const approved = await ctx.storage.updateTask(task.id, { pendingApproval: null });
        expect(approved.status).toBe("todo");
        expect(approved).not.toHaveProperty("pendingApproval");
        expect(await ctx.storage.getTask(task.id)).toEqual(approved);
      },
    );

    it("patches fields, clears with null and bumps updatedAt", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({
        projectId: project.id,
        title: "t",
        dueDate: "2026-12-31",
        priority: "high",
        labels: ["x"],
        order: 3,
      });
      const updated = await ctx.storage.updateTask(task.id, {
        title: "Renamed",
        dueDate: null,
        labels: null,
        priority: "urgent",
      });
      expect(updated).toMatchObject({
        id: task.id,
        title: "Renamed",
        priority: "urgent",
        order: 3,
        createdAt: task.createdAt,
      });
      expect(updated).not.toHaveProperty("dueDate");
      expect(updated).not.toHaveProperty("labels");
      expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(task.updatedAt));
      expect(await ctx.storage.getTask(task.id)).toEqual(updated);
    });

    it("reorders without touching updatedAt, updatedBy or activity", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t", order: 1 });
      const edited = await ctx.storage.updateTask(task.id, { title: "Edited" }, { actor: "claude" });
      const moved = await ctx.storage.updateTask(edited.id, { order: 2 }, { actor: "antigravity" });
      expect(moved).toEqual({ ...edited, order: 2 });
      const movedAgain = await ctx.storage.updateTask(edited.id, { order: 3 });
      expect(movedAgain).toEqual({ ...edited, order: 3 });
      expect(await ctx.storage.getTask(task.id)).toEqual(movedAgain);
    });
  });
}
