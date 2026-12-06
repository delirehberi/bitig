import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openHarness, type Harness } from "./harness";

describe("MCP run plan tools", () => {
  let harness: Harness;
  let storage: Harness["storage"];
  const call: Harness["call"] = (name, args) => harness.call(name, args);
  const task: Harness["task"] = (name, args) => harness.task(name, args);

  async function checklistItem(id: string, index: number) {
    return (await storage.getTask(id))?.checklist?.[index];
  }

  beforeEach(async () => {
    harness = await openHarness();
    ({ storage } = harness);
  });

  afterEach(async () => {
    await harness.close();
  });

  describe("run plan checklist", () => {
    beforeEach(async () => {
      await call("create_project", { name: "Bitig", key: "BIT" });
    });

    it("refuses set_plan over a checklist a person wrote and leaves it unchanged", async () => {
      const created = await task("add_task", { projectId: "BIT", title: "Person plan" });
      await storage.updateTask(created.id, { checklist: [{ text: "Ask the person first", done: false }] });

      const refused = await call("set_plan", { task: created.code, steps: ["Agent step"] });
      expect(refused.isError).toBe(true);
      expect((await storage.getTask(created.id))?.checklist).toEqual([{ text: "Ask the person first", done: false }]);
    });

    it("writes an empty checklist, then ticks steps one at a time with start and finish stamps and a skip note", async () => {
      const created = await task("add_task", { projectId: "BIT", title: "Stepwise run" });
      const written = await task("set_plan", { task: created.code, steps: ["First", "Second", "Third"] });
      expect(written.code).toBe("BIT-1");
      expect((await storage.getTask(created.id))?.checklist).toEqual([
        { text: "First", done: false },
        { text: "Second", done: false },
        { text: "Third", done: false },
      ]);

      await task("set_plan_step", { task: created.code, index: 1, status: "doing" });
      expect(await checklistItem(created.id, 0)).toMatchObject({
        text: "First",
        done: false,
        startedAt: expect.any(String) as string,
      });

      await task("set_plan_step", { task: created.code, index: 1, status: "done" });
      expect(await checklistItem(created.id, 0)).toMatchObject({
        text: "First",
        done: true,
        startedAt: expect.any(String) as string,
        completedAt: expect.any(String) as string,
      });

      await task("set_plan_step", { task: created.code, index: 2, status: "skipped", note: "Not needed for this run" });
      expect(await checklistItem(created.id, 1)).toMatchObject({
        text: "Second",
        done: true,
        completedAt: expect.any(String) as string,
      });
      expect(await storage.getComments(created.id)).toMatchObject([
        { body: "Step 2 is skipped: Not needed for this run", authorType: "agent" },
      ]);

      await task("set_plan_step", { task: created.code, index: 3, status: "doing" });
      await task("set_plan_step", { task: created.code, index: 3, status: "todo" });
      expect(await checklistItem(created.id, 2)).toEqual({ text: "Third", done: false });

      expect((await call("set_plan_step", { task: created.code, index: 4, status: "done" })).isError).toBe(true);
    });
  });
});
