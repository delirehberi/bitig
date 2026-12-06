import { describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "../../domain/errors";
import { ProjectSchema } from "../../domain/schemas";
import { PROJECT_KINDS } from "../../domain/constants";
import { createProject, MALFORMED_ID, UNKNOWN_ID, type ContractContext } from "./context";

export function registerProjectsContract(ctx: ContractContext): void {
  describe("projects", () => {
    it("starts empty", async () => {
      expect(await ctx.storage.getProjects()).toEqual([]);
      expect(await ctx.storage.getProject(UNKNOWN_ID)).toBeNull();
    });

    it("creates a project with defaults and reads it back", async () => {
      const project = await ctx.storage.createProject({ name: "  Bitig  " });
      expect(project).toMatchObject({ name: "Bitig", description: "", kind: "hobby" });
      expect(project.createdAt).toBe(project.updatedAt);
      expect(ProjectSchema.parse(project)).toEqual(project);
      expect(await ctx.storage.getProject(project.id)).toEqual(project);
      expect(await ctx.storage.getProjects()).toEqual([project]);
    });

    it.each(PROJECT_KINDS)("round-trips kind %s", async (kind) => {
      const project = await ctx.storage.createProject({ name: "p", kind });
      expect((await ctx.storage.getProject(project.id))?.kind).toBe(kind);
    });

    it("lists projects oldest first", async () => {
      const first = await createProject(ctx, "first");
      const second = await createProject(ctx, "second");
      expect((await ctx.storage.getProjects()).map((p) => p.id)).toEqual([first.id, second.id]);
    });

    it("updates fields, bumps updatedAt and keeps createdAt", async () => {
      const project = await createProject(ctx);
      const updated = await ctx.storage.updateProject(project.id, {
        name: "Renamed",
        description: "About",
        kind: "paid",
      });
      expect(updated).toMatchObject({
        id: project.id,
        name: "Renamed",
        description: "About",
        kind: "paid",
        createdAt: project.createdAt,
      });
      expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(project.updatedAt));
      expect(await ctx.storage.getProject(project.id)).toEqual(updated);
    });

    it("rejects invalid project input", async () => {
      const project = await createProject(ctx);
      await expect(ctx.storage.createProject({ name: "" })).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.createProject({ name: "p", kind: "commercial" } as never),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.updateProject(project.id, {})).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.updateProject(project.id, { kind: null } as never),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(await ctx.storage.getProjects()).toEqual([project]);
    });

    it("creates a project without resources by default", async () => {
      const project = await createProject(ctx);
      expect(project).not.toHaveProperty("resources");
      expect(project).not.toHaveProperty("archived");
      expect(project).not.toHaveProperty("runNotificationLevel");
    });

    it("persists and clears project runNotificationLevel", async () => {
      const created = await ctx.storage.createProject({ name: "Notified", runNotificationLevel: "milestones" });
      expect(created.runNotificationLevel).toBe("milestones");
      expect(await ctx.storage.getProject(created.id)).toEqual(created);

      const updated = await ctx.storage.updateProject(created.id, { runNotificationLevel: "silent" });
      expect(updated.runNotificationLevel).toBe("silent");
      expect(await ctx.storage.getProject(created.id)).toEqual(updated);

      const cleared = await ctx.storage.updateProject(created.id, { runNotificationLevel: null });
      expect(cleared).not.toHaveProperty("runNotificationLevel");
      expect(await ctx.storage.getProject(created.id)).toEqual(cleared);
    });

    it("archives and recovers a project", async () => {
      const project = await createProject(ctx);
      const archived = await ctx.storage.updateProject(project.id, { archived: true });
      expect(archived.archived).toBe(true);
      expect(await ctx.storage.getProject(project.id)).toEqual(archived);

      const renamed = await ctx.storage.updateProject(project.id, { name: "Still Archived" });
      expect(renamed.archived).toBe(true);

      const recovered = await ctx.storage.updateProject(project.id, { archived: false });
      expect(recovered).not.toHaveProperty("archived");
      expect(await ctx.storage.getProject(project.id)).toEqual(recovered);

      await ctx.storage.updateProject(project.id, { archived: true });
      const clearedWithNull = await ctx.storage.updateProject(project.id, { archived: null });
      expect(clearedWithNull).not.toHaveProperty("archived");
      expect(await ctx.storage.getProject(project.id)).toEqual(clearedWithNull);
    });

    it("round-trips resources in order", async () => {
      const resources = [
        { type: "repository", label: "GitHub", url: "https://github.com/acme/bitig" },
        { type: "issue_tracker", label: "Jira", url: "https://acme.atlassian.net/browse/BIT" },
        { type: "design", label: "Figma", url: "https://www.figma.com/design/abc/Bitig?node-id=1-2" },
      ] as const;
      const project = await ctx.storage.createProject({ name: "p", resources: [...resources] });
      expect(project.resources).toEqual(resources);
      expect(await ctx.storage.getProject(project.id)).toEqual(project);
      expect(await ctx.storage.getProjects()).toEqual([project]);
    });

    it("edits resources as a whole and clears them with null or []", async () => {
      const project = await ctx.storage.createProject({
        name: "p",
        resources: [{ type: "other", label: "Wiki", url: "https://wiki.example.com" }],
      });

      const edited = await ctx.storage.updateProject(project.id, {
        resources: [
          { type: "documentation", label: "Docs", url: "https://docs.example.com" },
          { type: "other", label: "Wiki (old)", url: "https://wiki.example.com" },
        ],
      });
      expect(edited.resources?.map((r) => r.label)).toEqual(["Docs", "Wiki (old)"]);
      expect(await ctx.storage.getProject(project.id)).toEqual(edited);

      const renamed = await ctx.storage.updateProject(project.id, { name: "Renamed" });
      expect(renamed.resources).toEqual(edited.resources);

      const emptied = await ctx.storage.updateProject(project.id, { resources: [] });
      expect(emptied).not.toHaveProperty("resources");
      expect(await ctx.storage.getProject(project.id)).toEqual(emptied);

      await ctx.storage.updateProject(project.id, {
        resources: [{ type: "other", label: "x", url: "https://x.example.com" }],
      });
      const cleared = await ctx.storage.updateProject(project.id, { resources: null });
      expect(cleared).not.toHaveProperty("resources");
      expect(await ctx.storage.getProject(project.id)).toEqual(cleared);
    });

    it("rejects invalid resources", async () => {
      const invalid = [
        { type: "other", label: "x", url: "javascript:alert(1)" },
        { type: "other", label: "x", url: "file:///etc/passwd" },
        { type: "other", label: "x", url: "not a url" },
        { type: "other", label: " ", url: "https://example.com" },
        { type: "chat", label: "x", url: "https://example.com" },
        { type: "other", label: "x" },
      ];
      for (const resource of invalid) {
        await expect(
          ctx.storage.createProject({ name: "p", resources: [resource] as never }),
        ).rejects.toBeInstanceOf(ValidationError);
      }
      expect(await ctx.storage.getProjects()).toEqual([]);
    });

    it("rejects malformed IDs", async () => {
      await expect(ctx.storage.getProject(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.deleteProject(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
    });

    it("throws NotFoundError when mutating a missing project", async () => {
      await expect(ctx.storage.updateProject(UNKNOWN_ID, { name: "x" })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(ctx.storage.deleteProject(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
    });
  });
  describe("deleteProject cascade", () => {
    it("removes the project's tasks and leaves others untouched", async () => {
      const doomed = await createProject(ctx, "doomed");
      const survivor = await createProject(ctx, "survivor");
      const doomedTask = await ctx.storage.saveTask({ projectId: doomed.id, title: "gone" });
      const survivorTask = await ctx.storage.saveTask({ projectId: survivor.id, title: "stays" });
      await ctx.storage.deleteProject(doomed.id);
      expect(await ctx.storage.getProject(doomed.id)).toBeNull();
      expect(await ctx.storage.getTask(doomedTask.id)).toBeNull();
      expect(await ctx.storage.getProjects()).toEqual([survivor]);
      expect(await ctx.storage.getTasks()).toEqual([survivorTask]);
    });
  });
}
