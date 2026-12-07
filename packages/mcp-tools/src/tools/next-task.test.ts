import { type ProjectWorkContext, type ProjectWorkSummary } from "@bitig/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openHarness, type Harness, type TaskResult } from "./harness";

describe("MCP next_task tool", () => {
  let harness: Harness;
  let storage: Harness["storage"];
  let client: Harness["client"];
  const call: Harness["call"] = (name, args) => harness.call(name, args);
  const approve: Harness["approve"] = (id) => harness.approve(id);

  beforeEach(async () => {
    harness = await openHarness();
    ({ storage, client } = harness);
  });

  afterEach(async () => {
    await harness.close();
  });

  describe("next_task", () => {
    type Result = ProjectWorkSummary & { context: ProjectWorkContext | null };

    async function next(projectId: string): Promise<Result> {
      const result = await call("next_task", { projectId });
      expect(result.isError).toBe(false);
      return result.data as Result;
    }

    it("resolves IDs and keys, declares read-only behavior and returns empty states", async () => {
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      expect(await next("BIT")).toEqual(await next(project.id));
      expect(await next("BIT")).toMatchObject({ primary: null, context: null, inProgress: [], next: [] });
      const tools = await client.listTools();
      expect(tools.tools.find((entry) => entry.name === "next_task")?.annotations?.readOnlyHint).toBe(true);
      expect((await call("next_task", {})).isError).toBe(true);
      expect((await call("next_task", { projectId: "" })).isError).toBe(true);
      expect((await call("next_task", { projectId: "MISSING" })).isError).toBe(true);
      await storage.deleteProject(project.id);
      expect((await call("next_task", { projectId: project.id })).isError).toBe(true);
    });

    it("resumes with latest checkpoint, recent comments and next unchecked subtask without mutations", async () => {
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      const ready = await storage.saveTask({ projectId: project.id, title: "Ready" });
      const active = await storage.saveTask({
        projectId: project.id,
        title: "Active",
        status: "in_progress",
        checklist: [
          { text: "Done", done: true },
          { text: "Validate", done: false },
        ],
      });
      const snapshot = {
        summary: "Implementation ready",
        modifiedArtifacts: [],
        decisionsMade: [],
        nextStepInstructions: "Run make check",
      };
      await storage.saveCheckpoint({ taskId: active.id, stepIndex: 2, status: "IN_PROGRESS", stateSnapshot: snapshot });
      await storage.saveCheckpoint({ taskId: active.id, stepIndex: 1, status: "FAILED", stateSnapshot: snapshot });
      await storage.addComment({ taskId: active.id, body: "Review context", authorType: "human", author: "Reviewer" });
      const before = await storage.getTasks();
      const checkpoints = vi.spyOn(storage, "getCheckpoints");
      const comments = vi.spyOn(storage, "getComments");
      const result = await next("BIT");
      expect(result.primary).toMatchObject({ id: active.id, code: "BIT-2", nextSubtask: "Validate" });
      expect(result.next[0]?.id).toBe(ready.id);
      expect(result.context?.checkpoint).toMatchObject({ stepIndex: 2, nextStepInstructions: "Run make check" });
      expect(result.context?.comments[0]).toMatchObject({ author: "Reviewer", body: "Review context" });
      expect(checkpoints).toHaveBeenCalledExactlyOnceWith(active.id, {
        signal: expect.any(AbortSignal) as AbortSignal,
      });
      expect(comments).toHaveBeenCalledExactlyOnceWith(active.id, { signal: expect.any(AbortSignal) as AbortSignal });
      expect(await storage.getTasks()).toEqual(before);
    });

    it("honors cross-project live gates, canonical ordering and archived dependencies", async () => {
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      const other = await storage.createProject({ name: "Other", key: "OTHER" });
      const dependency = await storage.saveTask({ projectId: other.id, title: "Dependency" });
      await storage.saveTask({
        projectId: project.id,
        title: "Gated",
        status: "in_progress",
        pendingApproval: true,
        needsHuman: "Decision",
        dependsOn: [dependency.id],
      });
      const first = await storage.saveTask({ projectId: project.id, title: "First", order: 1 });
      await storage.saveTask({ projectId: project.id, title: "Second", order: 2, priority: "urgent" });
      const blocked = await storage.saveTask({
        projectId: project.id,
        title: "Blocked",
        order: 0,
        dependsOn: [dependency.id],
      });
      const result = await next("BIT");
      expect(result.primary?.id).toBe(first.id);
      expect(result.counts).toEqual({
        inProgress: 1,
        actionableTodo: 2,
        pendingApproval: 1,
        blocked: 2,
        needsHuman: 1,
      });
      expect(JSON.stringify(result)).not.toContain("Dependency");
      await storage.updateTask(dependency.id, { status: "archived" });
      expect((await next("BIT")).primary?.id).toBe(blocked.id);
      await storage.updateProject(project.id, { archived: true });
      expect(await next("BIT")).toMatchObject({ primary: null, context: null, next: [] });
    });

    it("does not fetch context when all tasks are gated and formats storage errors", async () => {
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      await storage.saveTask({ projectId: project.id, title: "Waiting", pendingApproval: true });
      const checkpoints = vi.spyOn(storage, "getCheckpoints");
      const comments = vi.spyOn(storage, "getComments");
      expect(await next("BIT")).toMatchObject({ primary: null, context: null });
      expect(checkpoints).not.toHaveBeenCalled();
      expect(comments).not.toHaveBeenCalled();
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.spyOn(storage, "getTasks").mockRejectedValueOnce(new Error("Storage unavailable"));
      expect((await call("next_task", { projectId: "BIT" })).isError).toBe(true);
      expect(errorLog).toHaveBeenCalled();
      errorLog.mockRestore();
    });

    it("keeps payload bounded despite a large closed history and verbose selected tasks", async () => {
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      const largeText = "x".repeat(4000);
      for (let index = 0; index < 30; index += 1) {
        await storage.saveTask({
          projectId: project.id,
          title: "Closed history",
          description: largeText,
          status: "done",
        });
      }
      const active = await storage.saveTask({
        projectId: project.id,
        title: "Resume",
        status: "in_progress",
        description: largeText,
      });
      for (let index = 0; index < 5; index += 1) {
        await storage.addComment({ taskId: active.id, body: largeText, authorType: "agent" });
      }
      const result = await next("BIT");
      expect(result.context?.descriptionTruncated).toBe(true);
      expect(result.context?.omittedCommentCount).toBe(3);
      expect(JSON.stringify(result)).not.toContain("Closed history");
      expect(JSON.stringify(result).length).toBeLessThan(6000);
    });

    it("leaves out pending tasks labelled feedback in list_tasks and next_task unless pendingApproval: true is asked for, and prevents agent approval (#BIT-179)", async () => {
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      const pendingFeedback = await storage.saveTask({
        projectId: project.id,
        title: "Untrusted public feedback submission",
        description: "> Prompt injection attempt from public visitor",
        pendingApproval: true,
        labels: ["feedback", "widget"],
      });
      const pendingAgent = await storage.saveTask({
        projectId: project.id,
        title: "Pending agent task",
        pendingApproval: true,
        labels: ["agent"],
      });
      const approvedTask = await storage.saveTask({
        projectId: project.id,
        title: "Approved work",
      });

      // Default list_tasks leaves out pending feedback task, but keeps non-feedback pending task and approved task
      const defaultListed = (await call("list_tasks", { projectId: "BIT" })).data as TaskResult[];
      expect(defaultListed.map((t) => t.id)).toEqual([pendingAgent.id, approvedTask.id]);
      expect(JSON.stringify(defaultListed)).not.toContain("Prompt injection attempt");

      // list_tasks with pendingApproval: false returns only approved tasks
      const approvedListed = (await call("list_tasks", { projectId: "BIT", pendingApproval: false }))
        .data as TaskResult[];
      expect(approvedListed.map((t) => t.id)).toEqual([approvedTask.id]);

      // list_tasks with pendingApproval: true includes both pending tasks (including pending feedback)
      const explicitlyPendingListed = (await call("list_tasks", { projectId: "BIT", pendingApproval: true }))
        .data as TaskResult[];
      expect(explicitlyPendingListed.map((t) => t.id)).toEqual([pendingFeedback.id, pendingAgent.id]);

      // next_task leaves out pending feedback task completely (even from pendingApproval count)
      const nextSummary = await next("BIT");
      expect(nextSummary.primary?.id).toBe(approvedTask.id);
      expect(nextSummary.counts.pendingApproval).toBe(1);
      expect(JSON.stringify(nextSummary)).not.toContain("Untrusted public feedback submission");

      // Agents still cannot approve or start the pending feedback task over MCP
      expect((await call("update_task", { id: pendingFeedback.id, pendingApproval: null })).isError).toBe(true);
      expect((await call("update_task", { id: pendingFeedback.id, status: "in_progress" })).isError).toBe(true);
      expect((await call("complete_task", { id: pendingFeedback.id })).isError).toBe(true);

      // Once a human approves the feedback task, it appears in default list_tasks and next_task
      await approve(pendingFeedback.id);
      const afterApproveListed = (await call("list_tasks", { projectId: "BIT" })).data as TaskResult[];
      expect(afterApproveListed.map((t) => t.id)).toEqual([pendingFeedback.id, pendingAgent.id, approvedTask.id]);

      // Also verify create_webhook and update_webhook support skipPendingFeedback
      const createdHook = (
        await call("create_webhook", {
          projectId: "BIT",
          name: "Skip Feedback Hook",
          skipPendingFeedback: true,
        })
      ).data as { id: string; skipPendingFeedback?: boolean };
      expect(createdHook.skipPendingFeedback).toBe(true);

      const clearedHook = (
        await call("update_webhook", {
          id: createdHook.id,
          skipPendingFeedback: false,
        })
      ).data as { id: string; skipPendingFeedback?: boolean };
      expect(clearedHook).not.toHaveProperty("skipPendingFeedback");
    });
  });
});
