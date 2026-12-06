import { describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "../../domain/errors";
import type { Task } from "../../domain/types";
import { createProject, UNKNOWN_ID, type ContractContext } from "./context";

export function registerTasksWorkflowContract(ctx: ContractContext): void {
  describe("tasks", () => {
    it("edits the checklist as a whole and keeps item order", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({
        projectId: project.id,
        title: "t",
        checklist: [
          { text: "a", done: false },
          { text: "b", done: false },
        ],
      });

      // Check, rename, reorder and add in one replacement
      const edited = await ctx.storage.updateTask(task.id, {
        checklist: [
          { text: "c", done: false },
          { text: "b renamed", done: true },
          { text: "a", done: false },
        ],
      });
      expect(edited.checklist).toEqual([
        { text: "c", done: false },
        { text: "b renamed", done: true, completedAt: edited.updatedAt },
        { text: "a", done: false },
      ]);
      expect(await ctx.storage.getTask(task.id)).toEqual(edited);

      // Other patches leave it alone
      const retitled = await ctx.storage.updateTask(task.id, { title: "Retitled" });
      expect(retitled.checklist).toEqual(edited.checklist);

      // An empty list removes it, like null
      const emptied = await ctx.storage.updateTask(task.id, { checklist: [] });
      expect(emptied).not.toHaveProperty("checklist");
      expect(await ctx.storage.getTask(task.id)).toEqual(emptied);

      const restored = await ctx.storage.updateTask(task.id, { checklist: [{ text: "x", done: true }] });
      const cleared = await ctx.storage.updateTask(restored.id, { checklist: null });
      expect(cleared).not.toHaveProperty("checklist");
      expect(await ctx.storage.getTask(task.id)).toEqual(cleared);
    });

    it("stores an empty checklist as none", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t", checklist: [] });
      expect(task).not.toHaveProperty("checklist");
      expect(await ctx.storage.getTask(task.id)).toEqual(task);
    });

    it("rejects invalid checklist items", async () => {
      const project = await createProject(ctx);
      await expect(
        ctx.storage.saveTask({ projectId: project.id, title: "t", checklist: [{ text: " ", done: false }] }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.saveTask({
          projectId: project.id,
          title: "t",
          checklist: [{ text: "x" }] as never,
        }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(await ctx.storage.getTasks()).toEqual([]);
    });

    it("flags a task as needing a human and clears the flag", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t" });

      const flagged = await ctx.storage.updateTask(task.id, { needsHuman: "  Approve the schema change  " });
      expect(flagged.needsHuman).toBe("Approve the schema change");
      expect(await ctx.storage.getTask(task.id)).toEqual(flagged);

      // Other edits keep the flag
      const retitled = await ctx.storage.updateTask(task.id, { title: "renamed" });
      expect(retitled.needsHuman).toBe("Approve the schema change");

      const cleared = await ctx.storage.updateTask(task.id, { needsHuman: null });
      expect(cleared).not.toHaveProperty("needsHuman");
      expect(await ctx.storage.getTask(task.id)).toEqual(cleared);
    });

    it("keeps a task pending approval until a patch approves it", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t", pendingApproval: true });
      expect(task.pendingApproval).toBe(true);
      expect(await ctx.storage.getTask(task.id)).toEqual(task);

      // Other edits and completion keep the flag
      const retitled = await ctx.storage.updateTask(task.id, { title: "renamed" });
      expect(retitled.pendingApproval).toBe(true);
      const completed = await ctx.storage.completeTask(task.id);
      expect(completed.pendingApproval).toBe(true);

      const approved = await ctx.storage.updateTask(task.id, { pendingApproval: null });
      expect(approved).not.toHaveProperty("pendingApproval");
      expect(await ctx.storage.getTask(task.id)).toEqual(approved);
    });

    it("rejects false instead of silently clearing pending approval", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t" });
      await expect(
        ctx.storage.updateTask(task.id, { pendingApproval: false } as never),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(await ctx.storage.getTask(task.id)).toEqual(task);
    });

    it("rejects a blank needs-human reason", async () => {
      const project = await createProject(ctx);
      await expect(
        ctx.storage.saveTask({ projectId: project.id, title: "t", needsHuman: "   " }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(await ctx.storage.getTasks()).toEqual([]);
    });

    it("filters by project", async () => {
      const a = await createProject(ctx, "a");
      const b = await createProject(ctx, "b");
      const taskA = await ctx.storage.saveTask({ projectId: a.id, title: "a" });
      const taskB = await ctx.storage.saveTask({ projectId: b.id, title: "b" });
      expect(await ctx.storage.getTasks({ projectId: a.id })).toEqual([taskA]);
      expect(await ctx.storage.getTasks({ projectId: b.id })).toEqual([taskB]);
      expect(await ctx.storage.getTasks({ projectId: UNKNOWN_ID })).toEqual([]);
      expect(await ctx.storage.getTasks()).toEqual([taskA, taskB]);
      expect(await ctx.storage.getTasks({})).toEqual([taskA, taskB]);
    });

    it("returns tasks in canonical order", async () => {
      const project = await createProject(ctx);
      const save = (title: string, order?: number): Promise<Task> =>
        ctx.storage.saveTask(
          order === undefined
            ? { projectId: project.id, title }
            : { projectId: project.id, title, order },
        );
      const unsetFirst = await save("unset-first");
      const three = await save("three", 3);
      const unsetSecond = await save("unset-second");
      const one = await save("one", 1);
      const negative = await save("negative", -2);
      expect((await ctx.storage.getTasks()).map((t) => t.title)).toEqual(
        [negative, one, three, unsetFirst, unsetSecond].map((t) => t.title),
      );
    });

    it("moves a task to another existing project", async () => {
      const a = await createProject(ctx, "a");
      const b = await createProject(ctx, "b");
      const task = await ctx.storage.saveTask({ projectId: a.id, title: "t" });
      const moved = await ctx.storage.updateTask(task.id, { projectId: b.id });
      expect(moved.projectId).toBe(b.id);
      expect(await ctx.storage.getTasks({ projectId: a.id })).toEqual([]);
      expect(await ctx.storage.getTasks({ projectId: b.id })).toEqual([moved]);
    });

    it("refuses to move a task to a missing project", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t" });
      await expect(ctx.storage.updateTask(task.id, { projectId: UNKNOWN_ID })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      expect(await ctx.storage.getTask(task.id)).toEqual(task);
    });

    it("deletes a task", async () => {
      const project = await createProject(ctx);
      const keep = await ctx.storage.saveTask({ projectId: project.id, title: "keep" });
      const drop = await ctx.storage.saveTask({ projectId: project.id, title: "drop" });
      await ctx.storage.deleteTask(drop.id);
      expect(await ctx.storage.getTask(drop.id)).toBeNull();
      expect(await ctx.storage.getTasks()).toEqual([keep]);
    });

    it("throws NotFoundError when mutating a missing task", async () => {
      await expect(ctx.storage.updateTask(UNKNOWN_ID, { title: "x" })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(ctx.storage.deleteTask(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
    });
  });
}
