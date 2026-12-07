import { describe, expect, it } from "vitest";
import { NotFoundError } from "../../domain/errors";
import { UNKNOWN_ID, type ContractContext } from "./context";

export function registerInteroperabilityContract(ctx: ContractContext): void {
  describe("interoperability and bundles", () => {
    it("exports and imports a project bundle with exact fields and tasks", async () => {
      const project = await ctx.storage.createProject({
        name: "Export Test",
        kind: "open_source",
        resources: [{ type: "repository", label: "Code", url: "https://github.com/acme/export" }],
      });
      const t1 = await ctx.storage.saveTask({
        projectId: project.id,
        title: "Task 1",
        description: "Desc 1",
        status: "in_progress",
        priority: "urgent",
        dueDate: "2026-12-31",
        labels: ["bug", "core"],
        order: 10,
        checklist: [{ text: "Sub", done: true }],
        needsHuman: "Review the export",
      });
      const t2 = await ctx.storage.saveTask({
        projectId: project.id,
        title: "Task 2",
        isPublic: true,
        dependsOn: [t1.id],
      });
      const c1 = await ctx.storage.addComment({ taskId: t2.id, body: "On the public task" });
      const c2 = await ctx.storage.addComment({
        taskId: t1.id,
        body: "Context",
        authorType: "agent",
        author: "claude",
      });
      const touchedT1 = await ctx.storage.getTask(t1.id);
      const touchedT2 = await ctx.storage.getTask(t2.id);
      if (touchedT1 === null || touchedT2 === null) throw new Error("commented task was not found");

      const bundle = await ctx.storage.exportProject(project.id);
      expect(bundle.version).toBe(1);
      expect(bundle.project).toEqual(project);
      expect(bundle.tasks).toEqual([touchedT1, touchedT2]);
      expect(bundle.comments).toEqual([c1, c2]);

      // Delete project to test import restores it
      await ctx.storage.deleteProject(project.id);
      expect(await ctx.storage.getProject(project.id)).toBeNull();
      expect(await ctx.storage.getTasks({ projectId: project.id })).toEqual([]);

      // Import the bundle
      const importedProject = await ctx.storage.importProject(bundle);
      expect(importedProject).toEqual(project);
      expect(await ctx.storage.getProject(project.id)).toEqual(project);
      expect(await ctx.storage.getTasks({ projectId: project.id })).toEqual([touchedT1, touchedT2]);
      expect(await ctx.storage.getComments(t1.id)).toEqual([c2]);
      expect(await ctx.storage.getComments(t2.id)).toEqual([c1]);

      // Importing again changes nothing
      await ctx.storage.importProject(bundle);
      expect(await ctx.storage.getComments(t1.id)).toEqual([c2]);
    });

    it("exportProject throws NotFoundError on missing project", async () => {
      await expect(ctx.storage.exportProject(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("exports and imports a full backup bundle", async () => {
      const p1 = await ctx.storage.createProject({ name: "P1" });
      const p2 = await ctx.storage.createProject({ name: "P2" });
      const t1 = await ctx.storage.saveTask({ projectId: p1.id, title: "T1" });
      const t2 = await ctx.storage.saveTask({ projectId: p2.id, title: "T2" });
      const comment = await ctx.storage.addComment({ taskId: t2.id, body: "Backed up" });
      const touchedT2 = await ctx.storage.getTask(t2.id);
      if (touchedT2 === null) throw new Error("commented task was not found");

      const backup = await ctx.storage.exportAll();
      expect(backup.version).toBe(1);
      expect(backup.bundles.length).toBe(2);

      await ctx.storage.deleteProject(p1.id);
      await ctx.storage.deleteProject(p2.id);
      expect(await ctx.storage.getProjects()).toEqual([]);

      await ctx.storage.importBackup(backup);
      expect(await ctx.storage.getProjects()).toEqual([p1, p2]);
      expect(await ctx.storage.getTasks()).toEqual([t1, touchedT2]);
      expect(await ctx.storage.getComments(t2.id)).toEqual([comment]);
    });
  });
}
