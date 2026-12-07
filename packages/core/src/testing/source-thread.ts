import { describe, expect, it } from "vitest";
import { ValidationError } from "../domain/errors";
import type { StorageProvider } from "../storage/provider";

const CONVERSATION_ID = "01940000-0000-7000-8000-0000000000c1";

/** Contract for the conversation a task was drafted in (#BIT-275). */
export function describeSourceThread(getStorage: () => StorageProvider): void {
  describe("source conversation", () => {
    it("keeps sourceThreadId through reads, edits, completion and bundles", async () => {
      const storage = getStorage();
      const project = await storage.createProject({ name: "Project" });
      const task = await storage.saveTask({ projectId: project.id, title: "t", sourceThreadId: CONVERSATION_ID });
      expect(task.sourceThreadId).toBe(CONVERSATION_ID);
      expect(await storage.getTask(task.id)).toEqual(task);

      const updated = await storage.updateTask(task.id, { title: "renamed" });
      expect(updated.sourceThreadId).toBe(CONVERSATION_ID);
      const completed = await storage.completeTask(task.id);
      expect(completed.sourceThreadId).toBe(CONVERSATION_ID);

      const bundle = await storage.exportProject(project.id);
      await storage.deleteProject(project.id);
      await storage.importProject(bundle);
      expect((await storage.getTask(task.id))?.sourceThreadId).toBe(CONVERSATION_ID);
    });

    it("omits sourceThreadId by default and never lets a patch change it", async () => {
      const storage = getStorage();
      const project = await storage.createProject({ name: "Project" });
      const task = await storage.saveTask({ projectId: project.id, title: "t" });
      expect(task).not.toHaveProperty("sourceThreadId");
      await expect(storage.updateTask(task.id, { sourceThreadId: CONVERSATION_ID } as never)).rejects.toBeInstanceOf(
        ValidationError,
      );
    });
  });
}
