import { describe, expect, it } from "vitest";
import { ValidationError } from "../../domain/errors";
import { TaskSchema } from "../../domain/schemas";
import { createProject, MALFORMED_ID, UNKNOWN_ID, type ContractContext } from "./context";

export function registerContainmentContract(ctx: ContractContext): void {
  describe("containment", () => {
    it("round-trips parentId, preserves it on unrelated edits, reparents, and detaches with null", async () => {
      const project = await createProject(ctx);
      const parentA = await ctx.storage.saveTask({ projectId: project.id, title: "Parent A" });
      const parentB = await ctx.storage.saveTask({ projectId: project.id, title: "Parent B" });
      const child = await ctx.storage.saveTask({
        projectId: project.id,
        title: "Child",
        parentId: parentA.id,
      });

      expect(child.parentId).toBe(parentA.id);
      expect(TaskSchema.parse(child)).toEqual(child);
      expect(await ctx.storage.getTask(child.id)).toEqual(child);

      const renamed = await ctx.storage.updateTask(child.id, { title: "Child renamed" });
      expect(renamed.parentId).toBe(parentA.id);

      const reparented = await ctx.storage.updateTask(child.id, { parentId: parentB.id });
      expect(reparented.parentId).toBe(parentB.id);
      expect(await ctx.storage.getTask(child.id)).toEqual(reparented);

      const detached = await ctx.storage.updateTask(child.id, { parentId: null });
      expect(detached).not.toHaveProperty("parentId");
      expect(await ctx.storage.getTask(child.id)).toEqual(detached);
    });

    it("rejects self-parenting, unknown parents, cross-project parents, and containment cycles", async () => {
      const projectA = await createProject(ctx, "A");
      const projectB = await createProject(ctx, "B");
      const a = await ctx.storage.saveTask({ projectId: projectA.id, title: "a" });
      const b = await ctx.storage.saveTask({ projectId: projectA.id, title: "b", parentId: a.id });
      const c = await ctx.storage.saveTask({ projectId: projectA.id, title: "c", parentId: b.id });
      const foreign = await ctx.storage.saveTask({ projectId: projectB.id, title: "foreign" });

      await expect(
        ctx.storage.saveTask({ projectId: projectA.id, title: "bad", parentId: UNKNOWN_ID }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.saveTask({ projectId: projectA.id, title: "bad", parentId: MALFORMED_ID }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.saveTask({ projectId: projectA.id, title: "bad", parentId: foreign.id }),
      ).rejects.toBeInstanceOf(ValidationError);

      await expect(ctx.storage.updateTask(a.id, { parentId: a.id })).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.updateTask(a.id, { parentId: UNKNOWN_ID })).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.updateTask(a.id, { parentId: foreign.id })).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.updateTask(a.id, { parentId: b.id })).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.updateTask(a.id, { parentId: c.id })).rejects.toBeInstanceOf(ValidationError);

      expect(await ctx.storage.getTask(a.id)).toEqual(a);
      expect((await ctx.storage.getTask(b.id))?.parentId).toBe(a.id);
      expect((await ctx.storage.getTask(c.id))?.parentId).toBe(b.id);
    });

    it("rejects deleting a parent while children exist and allows delete after detaching", async () => {
      const project = await createProject(ctx);
      const parent = await ctx.storage.saveTask({ projectId: project.id, title: "Parent" });
      const child = await ctx.storage.saveTask({ projectId: project.id, title: "Child", parentId: parent.id });

      await expect(ctx.storage.deleteTask(parent.id)).rejects.toBeInstanceOf(ValidationError);
      expect(await ctx.storage.getTask(parent.id)).toEqual(parent);

      await ctx.storage.updateTask(child.id, { parentId: null });
      await ctx.storage.deleteTask(parent.id);
      expect(await ctx.storage.getTask(parent.id)).toBeNull();
      expect(await ctx.storage.getTask(child.id)).not.toBeNull();
    });

    it("rejects moving a task to another project while it has a parent or children", async () => {
      const projectA = await createProject(ctx, "A");
      const projectB = await createProject(ctx, "B");
      const parent = await ctx.storage.saveTask({ projectId: projectA.id, title: "Parent" });
      const child = await ctx.storage.saveTask({ projectId: projectA.id, title: "Child", parentId: parent.id });

      await expect(ctx.storage.updateTask(parent.id, { projectId: projectB.id })).rejects.toBeInstanceOf(
        ValidationError,
      );
      await expect(ctx.storage.updateTask(child.id, { projectId: projectB.id })).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect((await ctx.storage.getTask(parent.id))?.projectId).toBe(projectA.id);
      expect((await ctx.storage.getTask(child.id))?.projectId).toBe(projectA.id);

      await ctx.storage.updateTask(child.id, { parentId: null });
      const movedChild = await ctx.storage.updateTask(child.id, { projectId: projectB.id });
      const movedParent = await ctx.storage.updateTask(parent.id, { projectId: projectB.id });
      expect(movedChild.projectId).toBe(projectB.id);
      expect(movedParent.projectId).toBe(projectB.id);
    });
  });
}
