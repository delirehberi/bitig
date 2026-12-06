import { describe, expect, it } from "vitest";
import type { Project, Task } from "../../domain/types";
import type { ContractContext } from "./context";

function mutateProjectCopies(project: Project, listed: Project[]): void {
  project.name = "mutated";
  project.resources?.push({ type: "other", label: "pushed", url: "https://x.example.com" });
  const listedResource = listed[0]?.resources?.[0];
  if (listedResource) listedResource.label = "mutated";
}

function mutateTaskCopies(task: Task, listed: Task[]): void {
  task.title = "mutated";
  task.labels?.push("b");
  task.checklist?.push({ text: "pushed", done: false });
  listed[0]?.labels?.push("c");
  const listedItem = listed[0]?.checklist?.[0];
  if (listedItem) listedItem.done = true;
}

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

      mutateProjectCopies(project, await ctx.storage.getProjects());
      mutateTaskCopies(task, await ctx.storage.getTasks());

      expect(await ctx.storage.getProject(project.id)).toEqual(snapshotProject);
      expect(await ctx.storage.getTask(task.id)).toEqual(snapshotTask);
    });
  });
}
