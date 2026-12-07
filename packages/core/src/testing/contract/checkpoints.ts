import { describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "../../domain/errors";
import type { Task } from "../../domain/types";
import { createProject, MALFORMED_ID, UNKNOWN_ID, type ContractContext } from "./context";

export function registerCheckpointsContract(ctx: ContractContext): void {
  describe("checkpoints", () => {
    async function createTask(title = "t"): Promise<Task> {
      const project = await createProject(ctx);
      return ctx.storage.saveTask({ projectId: project.id, title });
    }

    const snapshot = (summary: string) => ({
      summary,
      modifiedArtifacts: ["src/a.ts"],
      decisionsMade: ["keep it simple"],
      nextStepInstructions: "Run the tests",
    });
    const input = (taskId: string, stepIndex: number, summary = `step ${String(stepIndex)}`) => ({
      taskId,
      stepIndex,
      status: "IN_PROGRESS" as const,
      stateSnapshot: snapshot(summary),
    });

    it("yields an empty list for a task without checkpoints or an unknown task", async () => {
      const task = await createTask();
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([]);
      expect(await ctx.storage.getCheckpoints(UNKNOWN_ID)).toEqual([]);
      await expect(ctx.storage.getCheckpoints(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
    });

    it("saves checkpoints and lists them ordered by step", async () => {
      const task = await createTask();
      const second = await ctx.storage.saveCheckpoint(input(task.id, 2));
      const first = await ctx.storage.saveCheckpoint(input(task.id, 0));
      expect(first.id).not.toBe(second.id);
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([first, second]);
    });

    it("upserts a step keeping its identity and creation time", async () => {
      const task = await createTask();
      const original = await ctx.storage.saveCheckpoint(input(task.id, 1, "first try"));
      const updated = await ctx.storage.saveCheckpoint({ ...input(task.id, 1, "second try"), status: "COMPLETED" });
      expect(updated.id).toBe(original.id);
      expect(updated.createdAt).toBe(original.createdAt);
      expect(updated.status).toBe("COMPLETED");
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([updated]);
    });

    it("records the saving actor and keeps the original author on overwrite", async () => {
      const task = await createTask();
      const saved = await ctx.storage.saveCheckpoint(input(task.id, 0), { actor: "claude" });
      expect(saved.createdBy).toBe("claude");
      const overwritten = await ctx.storage.saveCheckpoint(
        { ...input(task.id, 0), status: "FAILED" },
        { actor: "codex" },
      );
      expect(overwritten.createdBy).toBe("claude");
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([overwritten]);
      expect((await ctx.storage.saveCheckpoint(input(task.id, 1))).createdBy).toBeUndefined();
      const backfilled = await ctx.storage.saveCheckpoint(
        { ...input(task.id, 1), status: "COMPLETED" },
        { actor: "codex" },
      );
      expect(backfilled.createdBy).toBe("codex");
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([overwritten, backfilled]);
    });

    it("rejects invalid input and unknown tasks", async () => {
      const task = await createTask();
      await expect(ctx.storage.saveCheckpoint({ ...input(task.id, -1) })).rejects.toBeInstanceOf(ValidationError);
      await expect(
        ctx.storage.saveCheckpoint({ ...input(task.id, 0), status: "done" } as never),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(ctx.storage.saveCheckpoint({ ...input(task.id, 0), extra: true } as never)).rejects.toBeInstanceOf(
        ValidationError,
      );
      await expect(ctx.storage.saveCheckpoint(input(UNKNOWN_ID, 0))).rejects.toBeInstanceOf(NotFoundError);
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([]);
    });

    it("does not change the task or its workflow gates", async () => {
      const task = await createTask();
      await ctx.storage.saveCheckpoint(input(task.id, 0));
      expect(await ctx.storage.getTask(task.id)).toEqual(task);
    });

    it("travels with a task that moves and is removed with its task or project", async () => {
      const target = await createProject(ctx, "target");
      const doomedProject = await createProject(ctx, "doomed");
      const moving = await createTask("moving");
      const doomed = await ctx.storage.saveTask({ projectId: doomedProject.id, title: "doomed" });
      const survivor = await createTask("survivor");
      const movingCheckpoint = await ctx.storage.saveCheckpoint(input(moving.id, 0));
      await ctx.storage.saveCheckpoint(input(doomed.id, 0));
      const kept = await ctx.storage.saveCheckpoint(input(survivor.id, 0));

      await ctx.storage.updateTask(moving.id, { projectId: target.id });
      expect(await ctx.storage.getCheckpoints(moving.id)).toEqual([movingCheckpoint]);

      await ctx.storage.deleteTask(moving.id);
      expect(await ctx.storage.getCheckpoints(moving.id)).toEqual([]);

      await ctx.storage.deleteProject(doomedProject.id);
      expect(await ctx.storage.getCheckpoints(doomed.id)).toEqual([]);
      expect(await ctx.storage.getCheckpoints(survivor.id)).toEqual([kept]);
    });

    it("round-trips through project bundles, and old bundles import without checkpoints", async () => {
      const project = await createProject(ctx, "bundled");
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "bundled task" });
      const checkpoint = await ctx.storage.saveCheckpoint(input(task.id, 3));

      const bundle = await ctx.storage.exportProject(project.id);
      expect(bundle.checkpoints).toEqual([checkpoint]);

      await ctx.storage.deleteProject(project.id);
      await ctx.storage.importProject(bundle);
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([checkpoint]);

      await ctx.storage.importProject(bundle);
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([checkpoint]);

      const legacy = { ...bundle };
      delete legacy.checkpoints;
      await ctx.storage.deleteProject(project.id);
      await ctx.storage.importProject(legacy);
      expect(await ctx.storage.getCheckpoints(task.id)).toEqual([]);
    });
  });
}
