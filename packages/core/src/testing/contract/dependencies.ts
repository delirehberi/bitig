import { describe, expect, it } from "vitest";
import { ValidationError } from "../../domain/errors";
import { DEFAULT_OVERRIDE_ACTOR } from "../../domain/constants";
import { createProject, MALFORMED_ID, UNKNOWN_ID, type ContractContext } from "./context";

export function registerDependenciesContract(ctx: ContractContext): void {
  describe("dependencies", () => {
    it("round-trips dependsOn in order, edits it as a whole and clears it with null or []", async () => {
      const project = await createProject(ctx);
      const other = await createProject(ctx, "Other");
      const a = await ctx.storage.saveTask({ projectId: project.id, title: "a" });
      const b = await ctx.storage.saveTask({ projectId: other.id, title: "b" });
      const c = await ctx.storage.saveTask({ projectId: project.id, title: "c", dependsOn: [b.id, a.id] });
      expect(c.dependsOn).toEqual([b.id, a.id]);
      expect(await ctx.storage.getTask(c.id)).toEqual(c);

      const edited = await ctx.storage.updateTask(c.id, { dependsOn: [a.id] });
      expect(edited.dependsOn).toEqual([a.id]);
      expect(await ctx.storage.getTask(c.id)).toEqual(edited);

      // Other edits, completion and a move keep the list
      const renamed = await ctx.storage.updateTask(c.id, { title: "renamed" });
      expect(renamed.dependsOn).toEqual([a.id]);
      const moved = await ctx.storage.updateTask(c.id, { projectId: other.id });
      expect(moved.dependsOn).toEqual([a.id]);
      // a finished first: the REST API behind ApiStorage refuses to complete a blocked task
      await ctx.storage.completeTask(a.id);
      const completed = await ctx.storage.completeTask(c.id);
      expect(completed.dependsOn).toEqual([a.id]);

      const cleared = await ctx.storage.updateTask(c.id, { dependsOn: null });
      expect(cleared).not.toHaveProperty("dependsOn");
      expect(await ctx.storage.getTask(c.id)).toEqual(cleared);

      await ctx.storage.updateTask(c.id, { dependsOn: [a.id] });
      const emptied = await ctx.storage.updateTask(c.id, { dependsOn: [] });
      expect(emptied).not.toHaveProperty("dependsOn");
      expect(await ctx.storage.getTask(c.id)).toEqual(emptied);

      const none = await ctx.storage.saveTask({ projectId: project.id, title: "d", dependsOn: [] });
      expect(none).not.toHaveProperty("dependsOn");
    });

    it("rejects duplicates, malformed IDs and unknown tasks", async () => {
      const project = await createProject(ctx);
      const a = await ctx.storage.saveTask({ projectId: project.id, title: "a" });
      const b = await ctx.storage.saveTask({ projectId: project.id, title: "b" });
      await expect(
        ctx.storage.saveTask({ projectId: project.id, title: "t", dependsOn: [a.id, a.id] }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.saveTask({ projectId: project.id, title: "t", dependsOn: [MALFORMED_ID] }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.saveTask({ projectId: project.id, title: "t", dependsOn: [UNKNOWN_ID] }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.updateTask(b.id, { dependsOn: [a.id, UNKNOWN_ID] })).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect(await ctx.storage.getTasks()).toEqual([a, b]);
    });

    it("rejects a dependency on the task itself", async () => {
      const project = await createProject(ctx);
      const a = await ctx.storage.saveTask({ projectId: project.id, title: "a" });
      await expect(ctx.storage.updateTask(a.id, { dependsOn: [a.id] })).rejects.toBeInstanceOf(ValidationError);
      expect(await ctx.storage.getTask(a.id)).toEqual(a);
    });

    it("rejects a dependency that closes a cycle and names it", async () => {
      const project = await createProject(ctx);
      const a = await ctx.storage.saveTask({ projectId: project.id, title: "a" });
      const b = await ctx.storage.saveTask({ projectId: project.id, title: "b", dependsOn: [a.id] });
      const c = await ctx.storage.saveTask({ projectId: project.id, title: "c", dependsOn: [b.id] });

      await expect(ctx.storage.updateTask(a.id, { dependsOn: [b.id] })).rejects.toBeInstanceOf(ValidationError);
      const error: unknown = await ctx.storage.updateTask(a.id, { dependsOn: [c.id] }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).message).toContain(`${a.id} → ${c.id} → ${b.id} → ${a.id}`);
      expect(await ctx.storage.getTask(a.id)).toEqual(a);

      // A diamond is not a cycle
      const d = await ctx.storage.saveTask({ projectId: project.id, title: "d", dependsOn: [b.id, c.id] });
      expect(d.dependsOn).toEqual([b.id, c.id]);
    });

    it("removes a deleted task from other tasks' dependsOn without touching updatedAt", async () => {
      const project = await createProject(ctx);
      const a = await ctx.storage.saveTask({ projectId: project.id, title: "a" });
      const b = await ctx.storage.saveTask({ projectId: project.id, title: "b" });
      const c = await ctx.storage.saveTask({ projectId: project.id, title: "c", dependsOn: [a.id, b.id] });
      const d = await ctx.storage.saveTask({ projectId: project.id, title: "d", dependsOn: [a.id] });

      await ctx.storage.deleteTask(a.id);

      expect(await ctx.storage.getTask(c.id)).toEqual({ ...c, dependsOn: [b.id] });
      const after = await ctx.storage.getTask(d.id);
      expect(after).not.toHaveProperty("dependsOn");
      // toEqual ignores the undefined key, so this checks every other field, updatedAt included
      expect(after).toEqual({ ...d, dependsOn: undefined });
    });

    it("records a person's override of unfinished dependencies in the activity", async () => {
      const project = await createProject(ctx);
      const a = await ctx.storage.saveTask({ projectId: project.id, title: "a" });
      const b = await ctx.storage.saveTask({ projectId: project.id, title: "b", dependsOn: [a.id] });
      const blocker = `${project.key ?? ""}-${String(a.number)}`;

      // Not a status change: nothing is overridden
      const renamed = await ctx.storage.updateTask(b.id, { title: "renamed" }, { overrideBlockedBy: [blocker] });
      expect(renamed).not.toHaveProperty("activity");

      const started = await ctx.storage.updateTask(
        b.id,
        { status: "in_progress" },
        { actor: "emre", overrideBlockedBy: [blocker] },
      );
      expect(started.activity).toEqual([
        {
          action: "dependency_override",
          actor: "emre",
          timestamp: started.updatedAt,
          fromStatus: "todo",
          toStatus: "in_progress",
          blockedBy: [blocker],
        },
        {
          action: "status_changed",
          actor: "emre",
          timestamp: started.updatedAt,
          fromStatus: "todo",
          toStatus: "in_progress",
        },
      ]);
      expect(await ctx.storage.getTask(b.id)).toEqual(started);

      // Without an actor the override is still recorded, under a generic one
      const completed = await ctx.storage.completeTask(b.id, { overrideBlockedBy: [blocker] });
      expect(completed.activity).toEqual([
        ...(started.activity ?? []),
        {
          action: "dependency_override",
          actor: DEFAULT_OVERRIDE_ACTOR,
          timestamp: completed.updatedAt,
          fromStatus: "in_progress",
          toStatus: "done",
          blockedBy: [blocker],
        },
      ]);
      expect(await ctx.storage.getTask(b.id)).toEqual(completed);
    });

    it("removes a deleted project's tasks from dependencies in other projects", async () => {
      const doomed = await createProject(ctx, "Doomed");
      const kept = await createProject(ctx, "Kept");
      const a = await ctx.storage.saveTask({ projectId: doomed.id, title: "a" });
      const b = await ctx.storage.saveTask({ projectId: kept.id, title: "b" });
      const c = await ctx.storage.saveTask({ projectId: kept.id, title: "c", dependsOn: [a.id, b.id] });

      await ctx.storage.deleteProject(doomed.id);

      expect(await ctx.storage.getTask(c.id)).toEqual({ ...c, dependsOn: [b.id] });
    });
  });
}
