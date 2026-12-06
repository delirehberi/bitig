import { describe, expect, it } from "vitest";
import type { ContractContext } from "./context";

export function registerIntegrityContract(ctx: ContractContext): void {
  describe("integrity", () => {
    it("returns copies that cannot mutate stored state", async () => {
      const project = await ctx.storage.createProject({
        name: "p",
        resources: [{ type: "other", label: "Site", url: "https://example.com" }],
      });
      const task = await ctx.storage.saveTask({
        projectId: project.id,
        title: "t",
        labels: ["a"],
        checklist: [{ text: "item", done: false }],
      });
      const snapshotProject = {
        ...project,
        resources: [{ type: "other", label: "Site", url: "https://example.com" }],
      };
      const snapshotTask = { ...task, labels: ["a"], checklist: [{ text: "item", done: false }] };

      project.name = "mutated";
      project.resources?.push({ type: "other", label: "pushed", url: "https://x.example.com" });
      const listedProject = (await ctx.storage.getProjects())[0]?.resources?.[0];
      if (listedProject) listedProject.label = "mutated";
      task.title = "mutated";
      task.labels?.push("b");
      task.checklist?.push({ text: "pushed", done: false });
      const listed = await ctx.storage.getTasks();
      listed[0]?.labels?.push("c");
      const listedItem = listed[0]?.checklist?.[0];
      if (listedItem) listedItem.done = true;

      expect(await ctx.storage.getProject(project.id)).toEqual(snapshotProject);
      expect(await ctx.storage.getTask(task.id)).toEqual(snapshotTask);
    });
  });
}
