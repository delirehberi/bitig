import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openHarness, type Harness } from "./harness";

describe("MCP checkpoint tools", () => {
  let harness: Harness;
  let storage: Harness["storage"];
  const call: Harness["call"] = (name, args) => harness.call(name, args);

  beforeEach(async () => {
    harness = await openHarness();
    ({ storage } = harness);
  });

  afterEach(async () => {
    await harness.close();
  });

  describe("checkpoints", () => {
    const snapshot = (summary: string) => ({
      summary,
      modifiedArtifacts: ["src/a.ts"],
      decisionsMade: ["keep it small"],
      nextStepInstructions: "Run the tests",
    });

    async function seed(): Promise<{ id: string }> {
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      return storage.saveTask({ projectId: project.id, title: "Long job" });
    }

    it("saves by ticket code with a compact confirmation and resumes from the latest step", async () => {
      const task = await seed();
      const saved = await call("save_checkpoint", {
        taskId: "BIT-1",
        stepIndex: 0,
        status: "COMPLETED",
        stateSnapshot: snapshot("Schema done"),
      });
      expect(saved.isError).toBe(false);
      expect(saved.data).toEqual({
        success: true,
        taskId: "BIT-1",
        checkpointId: expect.any(String) as string,
        stepIndex: 0,
        status: "COMPLETED",
      });
      expect(JSON.stringify(saved.data)).not.toContain("Schema done");
      await call("save_checkpoint", {
        taskId: "BIT-1",
        stepIndex: 1,
        status: "IN_PROGRESS",
        stateSnapshot: snapshot("Routes half done"),
      });

      const resumed = (await call("resume_from_checkpoint", { taskId: "BIT-1" })).data as {
        task: { id: string; code: string };
        checkpoint: { stepIndex: number };
        history: { stepIndex: number; summary: string }[];
      };
      expect(resumed.task).toMatchObject({ id: task.id, code: "BIT-1" });
      expect(resumed.checkpoint.stepIndex).toBe(1);
      expect(resumed.history).toEqual([{ stepIndex: 0, status: "COMPLETED", summary: "Schema done" }]);

      const earlier = (await call("resume_from_checkpoint", { taskId: "BIT-1", stepIndex: 0 })).data as {
        checkpoint: { stepIndex: number };
      };
      expect(earlier.checkpoint.stepIndex).toBe(0);
    });

    it("overwrites a step instead of adding one", async () => {
      const task = await seed();
      const args = { taskId: "BIT-1", stepIndex: 2, status: "IN_PROGRESS" };
      await call("save_checkpoint", { ...args, stateSnapshot: snapshot("first") });
      await call("save_checkpoint", { ...args, status: "FAILED", stateSnapshot: snapshot("second") });
      expect(await storage.getCheckpoints(task.id)).toMatchObject([
        { status: "FAILED", stateSnapshot: { summary: "second" } },
      ]);
    });

    it("rejects unknown fields, oversize snapshots, bad steps and unknown tasks", async () => {
      const task = await seed();
      const base = { taskId: "BIT-1", stepIndex: 0, status: "PENDING", stateSnapshot: snapshot("ok") };
      for (const bad of [
        { ...base, stepIndex: -1 },
        { ...base, stepIndex: 1.5 },
        { ...base, status: "done" },
        { ...base, stateSnapshot: { ...snapshot("ok"), extra: true } },
        { ...base, stateSnapshot: snapshot("x".repeat(501)) },
        { ...base, stateSnapshot: { ...snapshot("ok"), nextStepInstructions: "x".repeat(4001) } },
        { ...base, taskId: "BIT-99" },
      ]) {
        expect((await call("save_checkpoint", bad)).isError).toBe(true);
      }
      expect(await storage.getCheckpoints(task.id)).toEqual([]);
      expect((await call("resume_from_checkpoint", { taskId: "BIT-99" })).isError).toBe(true);
    });

    it("never changes approval, blocking or needs-human state, and reports the live gates on resume", async () => {
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      const blocker = await storage.saveTask({ projectId: project.id, title: "Blocker" });
      const secondBlocker = await storage.saveTask({
        projectId: project.id,
        title: "Second blocker",
        status: "in_progress",
      });
      const gated = await storage.saveTask({
        projectId: project.id,
        title: "Gated",
        pendingApproval: true,
        needsHuman: "Pick a key",
        dependsOn: [blocker.id, secondBlocker.id],
      });
      const before = await storage.getTask(gated.id);
      await call("save_checkpoint", {
        taskId: "BIT-3",
        stepIndex: 0,
        status: "WAITING_HUMAN_APPROVAL",
        stateSnapshot: snapshot("Waiting"),
      });
      expect(await storage.getTask(gated.id)).toEqual(before);

      const refused = await call("update_task", { id: "BIT-3", status: "in_progress" });
      expect(refused.isError).toBe(true);

      interface ResumeGates {
        gates: {
          pendingApproval: boolean;
          needsHuman: string | null;
          dependencies: { id: string; status: string | null; blocked: boolean }[];
        };
      }

      const resumedInitial = (await call("resume_from_checkpoint", { taskId: "BIT-3" })).data as ResumeGates;
      expect(resumedInitial.gates).toEqual({
        pendingApproval: true,
        needsHuman: "Pick a key",
        dependencies: [
          { id: blocker.id, status: "todo", blocked: true },
          { id: secondBlocker.id, status: "in_progress", blocked: true },
        ],
      });

      // Transition first prerequisite: todo -> in_progress -> done -> archived while second remains in_progress
      await call("update_task", { id: "BIT-1", status: "in_progress" });
      expect(
        ((await call("resume_from_checkpoint", { taskId: "BIT-3" })).data as ResumeGates).gates.dependencies,
      ).toEqual([
        { id: blocker.id, status: "in_progress", blocked: true },
        { id: secondBlocker.id, status: "in_progress", blocked: true },
      ]);

      await call("complete_task", { id: "BIT-1" });
      expect(((await call("resume_from_checkpoint", { taskId: "BIT-3" })).data as ResumeGates).gates).toEqual({
        pendingApproval: true,
        needsHuman: "Pick a key",
        dependencies: [
          { id: blocker.id, status: "done", blocked: false },
          { id: secondBlocker.id, status: "in_progress", blocked: true },
        ],
      });

      await call("update_task", { id: "BIT-1", status: "archived" });
      const resumedMixed = (await call("resume_from_checkpoint", { taskId: "BIT-3" })).data as ResumeGates;
      expect(resumedMixed.gates).toEqual({
        pendingApproval: true,
        needsHuman: "Pick a key",
        dependencies: [
          { id: blocker.id, status: "archived", blocked: false },
          { id: secondBlocker.id, status: "in_progress", blocked: true },
        ],
      });
      // Consistent with get_task and list_tasks: only unfinished BIT-2 is in blockedBy
      expect((await call("get_task", { id: "BIT-3" })).data).toMatchObject({
        blockedBy: ["BIT-2"],
      });

      // Complete and archive second prerequisite; stored needsHuman and pendingApproval remain intact
      await call("complete_task", { id: "BIT-2" });
      await call("update_task", { id: "BIT-2", status: "archived" });
      const resumedSatisfied = (await call("resume_from_checkpoint", { taskId: "BIT-3" })).data as ResumeGates;
      expect(resumedSatisfied.gates).toEqual({
        pendingApproval: true,
        needsHuman: "Pick a key",
        dependencies: [
          { id: blocker.id, status: "archived", blocked: false },
          { id: secondBlocker.id, status: "archived", blocked: false },
        ],
      });
      expect((await call("get_task", { id: "BIT-3" })).data).not.toHaveProperty("blockedBy");
      expect((await call("list_tasks", { projectId: "BIT", blocked: true })).data).toEqual([]);
    });
  });
});
