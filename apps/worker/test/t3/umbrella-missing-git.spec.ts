import type { AgentRun, T3GitMetadata, Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";

const CLEAN_METADATA: T3GitMetadata = {
  branch: "bitig/BIT-1",
  headSha: "a".repeat(40),
  worktreePath: "/tmp/bitig/BIT-1",
  dirty: false,
};

describe("finished umbrellas missing clean Git metadata (#BIT-455)", () => {
  it.each([
    { name: "missing metadata", metadata: {}, flagged: true },
    { name: "dirty worktree", metadata: { ...CLEAN_METADATA, dirty: true }, flagged: true },
    { name: "unknown clean state", metadata: { ...CLEAN_METADATA, dirty: null }, flagged: true },
    { name: "missing HEAD", metadata: { ...CLEAN_METADATA, headSha: null }, flagged: true },
    { name: "clean metadata", metadata: CLEAN_METADATA, flagged: false },
    { name: "existing human request", metadata: {}, note: "Need a product decision", flagged: false },
    { name: "finished children", metadata: {}, finishedChild: true, flagged: false },
    { name: "working umbrella", metadata: {}, working: true, flagged: false },
  ])("handles $name without silently stranding children", async (testCase) => {
    const context = await createT3TestContext();
    await context.connectT3Host();
    const project = await context.createMappedBitigProject();
    const createTask = async (input: Record<string, unknown>): Promise<Task> => {
      const response = await context.request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, ...input }),
      });
      expect(response.status).toBe(201);
      return response.json<Task>();
    };
    const umbrella = await createTask({ title: "Umbrella", needsHuman: testCase.note });
    await createTask({
      title: "Waiting child",
      parentId: umbrella.id,
      status: testCase.finishedChild ? "done" : "todo",
    });
    const launched = await context.request(`/api/tasks/${umbrella.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(launched.status).toBe(201);
    const { run } = await launched.json<{ run: AgentRun }>();
    const store = new T3D1Store(env.DB);
    await store.updateAgentRunGitMetadata(umbrella.id, run.id, run.threadId, testCase.metadata, Date.now());
    context.mockState.threadStatus = testCase.working ? "running" : "idle";
    context.mockState.activeRunId = testCase.working ? "active-run" : null;
    context.mockState.recentRunStatus = testCase.working ? "running" : "completed";
    const response = await context.request("/api/t3/runs");
    expect(response.status).toBe(200);
    const readTask = async (): Promise<Task> => (await context.request(`/api/tasks/${umbrella.id}`)).json<Task>();
    const task = await readTask();
    if (testCase.flagged) {
      expect(task.needsHuman).toContain("finished with waiting children but without clean git metadata");
      expect(task.needsHuman).toContain("report_t3_git_metadata");
    } else {
      expect(task.needsHuman).toBe(testCase.note);
    }
    await context.request("/api/t3/runs");
    expect((await readTask()).updatedAt).toBe(task.updatedAt);
  });
});
