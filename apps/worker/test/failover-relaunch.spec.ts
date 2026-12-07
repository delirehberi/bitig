import { env } from "cloudflare:workers";
import { DEFAULT_ORGANISATION_ID, ModelSwitchRefusedError, defaultIdGenerator } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { switchOrRelaunch } from "../src/failover/relaunch";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { createFailoverRuntime } from "./helpers/failover-runtime";

const NOW = Date.parse("2026-12-03T10:00:00Z");
const TARGET = {
  providerInstanceId: "codex",
  model: "codex-test",
  levelKey: "strong",
  startedAt: new Date(NOW).toISOString(),
};
const STEP = {
  target: TARGET,
  selection: { providerInstanceId: TARGET.providerInstanceId, model: TARGET.model },
  stopMessage: "Claude hit its usage limit",
  clientRequestId: "failover:step-1",
};

async function setup() {
  const storage = new D1Storage(env.DB);
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const project = await storage.createProject({ name: "Checkpoint fallback" });
  const task = await storage.saveTask({
    projectId: project.id,
    title: "Preserve edits",
    description: "Finish the existing fix",
  });
  const parent = await storage.saveTask({ projectId: project.id, title: "Parent" });
  await env.DB.prepare("UPDATE tasks SET pending_approval = 0, status = 'in_progress' WHERE id = ?")
    .bind(task.id)
    .run();
  const saved = await store.saveAgentRun({
    id: defaultIdGenerator(),
    taskId: task.id,
    t3ProjectId: "project-1",
    hostId: "host-1",
    threadId: "old-session",
    state: "limited",
    providerInstanceId: "claude",
    model: "opus",
    parentTaskId: parent.id,
    workspaceStrategy: "worktree",
    startedAt: NOW,
    updatedAt: NOW,
  });
  const run = await store.claimAgentRunFailover(
    saved,
    {
      providerHistory: [
        { providerInstanceId: "claude", model: "opus", startedAt: new Date(NOW).toISOString() },
        TARGET,
      ],
    },
    NOW,
  );
  if (!run) throw new Error("Missing fixture run");
  const runtime = createFailoverRuntime();
  runtime.capabilities.inPlaceModelSwitch = false;
  const deps = { storage, store, runtime, commentAuthor: "bitig" };
  return { storage, store, task, run, runtime, launch: () => switchOrRelaunch(deps, run, STEP, NOW) };
}

describe("same-worktree checkpoint fallback (BIT-298)", () => {
  beforeEach(async () => applyD1Migrations(env.DB));

  it("preserves logical identity, hierarchy, edits and linked session history", async () => {
    const fixture = await setup();
    await fixture.storage.saveCheckpoint({
      taskId: fixture.task.id,
      stepIndex: 2,
      status: "IN_PROGRESS",
      stateSnapshot: {
        summary: "Parser fixed",
        modifiedArtifacts: ["parser.ts"],
        decisionsMade: [],
        nextStepInstructions: "Test the parser",
      },
    });
    const result = await fixture.launch();
    expect(result).toMatchObject({
      id: fixture.run.id,
      threadId: "replacement-session",
      parentTaskId: fixture.run.parentTaskId,
      state: "working",
      providerInstanceId: "codex",
    });
    expect(result?.providerHistory).toEqual([
      expect.objectContaining({
        sessionId: "old-session",
        supersededBySessionId: "replacement-session",
        supersededAt: new Date(NOW).toISOString(),
      }),
      expect.objectContaining({ sessionId: "replacement-session" }),
    ]);
    const input = fixture.runtime.launch.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      worktreePath: "/worktrees/BIT-1",
      branch: "bitig/BIT-1",
      hostId: "host-1",
      projectId: "project-1",
      selection: STEP.selection,
      runtimeMode: "approval-required",
      clientRequestId: "failover:step-1:relaunch",
    });
    for (const text of [
      "Finish the existing fix",
      "Parser fixed",
      "Test the parser",
      "Keep the uncommitted fix.",
      "git status",
      fixture.run.id,
    ]) {
      expect(input?.prompt).toContain(text);
    }
    expect(fixture.runtime.send).not.toHaveBeenCalled();
    expect(await fixture.store.claimAgentRunFailover(fixture.run, { state: "failed" }, NOW)).toBeUndefined();
  });

  it.each(["working", "waiting_for_approval"] as const)(
    "refuses concurrent execution while the old session is %s",
    async (state) => {
      const fixture = await setup();
      fixture.runtime.readRun.mockResolvedValue({ state });
      await expect(fixture.launch()).rejects.toThrow("Cannot relaunch while");
      expect(fixture.runtime.launch).not.toHaveBeenCalled();
    },
  );

  it.each([{}, { branch: "branch" }, { worktreePath: "/checkout" }])(
    "refuses unknown checkout identity: %j",
    async (gitMetadata) => {
      const fixture = await setup();
      fixture.runtime.readContinuationContext.mockResolvedValue({ gitMetadata, messages: [] });
      await expect(fixture.launch()).rejects.toThrow("known branch and worktree path");
      expect(fixture.runtime.launch).not.toHaveBeenCalled();
    },
  );

  it.each(["approval", "human", "dependency", "finished"])("honors the live %s gate", async (gate) => {
    const fixture = await setup();
    if (gate === "approval")
      await env.DB.prepare("UPDATE tasks SET pending_approval = 1 WHERE id = ?").bind(fixture.task.id).run();
    if (gate === "human") await fixture.storage.updateTask(fixture.task.id, { needsHuman: "Review first" });
    if (gate === "finished") await fixture.storage.updateTask(fixture.task.id, { status: "done" });
    if (gate === "dependency") {
      const dependency = await fixture.storage.saveTask({ projectId: fixture.task.projectId, title: "Unfinished" });
      await fixture.storage.updateTask(fixture.task.id, { dependsOn: [dependency.id] });
    }
    await expect(fixture.launch()).rejects.toThrow(/Cannot relaunch/);
    expect(fixture.runtime.launch).not.toHaveBeenCalled();
  });

  it("does not relaunch on an uncertain transport error", async () => {
    const fixture = await setup();
    fixture.runtime.capabilities.inPlaceModelSwitch = true;
    fixture.runtime.switchModel.mockRejectedValue(new Error("Connection lost"));
    await expect(fixture.launch()).rejects.toThrow("Connection lost");
    expect(fixture.runtime.launch).not.toHaveBeenCalled();
  });

  it("falls back after an explicit refusal and bounds recent message context", async () => {
    const fixture = await setup();
    fixture.runtime.capabilities.inPlaceModelSwitch = true;
    fixture.runtime.switchModel.mockRejectedValue(new ModelSwitchRefusedError("failed", "Delegated child"));
    fixture.runtime.readContinuationContext.mockResolvedValue({
      gitMetadata: { branch: "bitig/BIT-1", worktreePath: "/worktrees/BIT-1" },
      messages: [
        { role: "user", text: "old-message" },
        ...Array.from({ length: 6 }, () => ({ role: "assistant" as const, text: "x".repeat(4_001) })),
      ],
    });
    await fixture.launch();
    const prompt = fixture.runtime.launch.mock.calls[0]?.[0].prompt ?? "";
    expect(prompt).not.toContain("old-message");
    expect(prompt).not.toContain("x".repeat(4_001));
    expect(prompt).toContain("x".repeat(4_000));
  });

  it("propagates a launch failure without superseding the original session", async () => {
    const fixture = await setup();
    fixture.runtime.launch.mockRejectedValue(new Error("Host unavailable"));
    await expect(fixture.launch()).rejects.toThrow("Host unavailable");
    expect(await fixture.store.getAgentRunByTaskId(fixture.task.id)).toMatchObject({
      threadId: "old-session",
      providerInstanceId: "claude",
    });
  });

  it("reuses the launch identity after an interrupted persistence step", async () => {
    const fixture = await setup();
    vi.spyOn(fixture.store, "claimAgentRunFailover").mockRejectedValueOnce(new Error("Write interrupted"));
    await expect(fixture.launch()).rejects.toThrow("Write interrupted");
    await fixture.launch();
    expect(fixture.runtime.launch).toHaveBeenCalledTimes(2);
    expect(fixture.runtime.launch.mock.calls[1]?.[0]).toEqual(fixture.runtime.launch.mock.calls[0]?.[0]);
    expect(await fixture.store.getAgentRunByTaskId(fixture.task.id)).toMatchObject({ threadId: "replacement-session" });
  });
});
