import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { AgentRun, Task } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import type { MockT3ServerState } from "./helpers/mock-state";
import { createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";
import { verifyLevelRemovalAndRestore, verifyUnmappedAndQueuedLaunches } from "./helpers/run-levels-launch-steps";
import { setupRunLevelsAndProjects } from "./helpers/run-levels-steps";

describe("org run levels and launch levels (#BIT-151)", () => {
  let hostAState: MockT3ServerState;
  let hostBState: MockT3ServerState;
  let multiApp: ReturnType<typeof createApp>;
  let testClientIp: string;

  const { multiRequest, authorizeHost, multiMcpCall } = createMultiHostRequests(
    () => multiApp,
    () => testClientIp,
  );

  beforeEach(async () => {
    ({ hostAState, hostBState, multiApp, testClientIp } = await createMultiHostContext());
  });

  it("manages org run levels with capability validation and replacement keys, protects manual run profiles, and resolves models and options across all T3 launch paths (#BIT-186)", async () => {
    const { hostA, hostB, editorAuth, outsiderAuth, projA, projB } = await setupRunLevelsAndProjects(
      { hostAState, hostBState },
      { multiRequest, authorizeHost, multiMcpCall },
    );

    // 4. Task run profiles: MCP add_task/update_task vs REST PUT /api/tasks/:id/run-profile (manual lock)
    const mcpAdded = await multiMcpCall("add_task", {
      projectId: projA.id,
      title: "Agent profiled task",
      runProfile: {
        level: "low",
        touches: ["src/index.ts"],
        parallelSafe: true,
        reason: "Agent initial estimate",
      },
    });
    expect(mcpAdded.isError).toBeFalsy();
    const task1 = JSON.parse(mcpAdded.text) as Task & {
      runProfile: { level: string; source: string; touches: string[]; parallelSafe: boolean; reason: string };
    };
    expect(task1.runProfile).toMatchObject({
      level: "low",
      touches: ["src/index.ts"],
      parallelSafe: true,
      reason: "Agent initial estimate",
      source: "agent",
    });

    // Approve task1 so it can be launched
    await multiRequest(`/api/tasks/${task1.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pendingApproval: null }),
    });

    // Person sets run profile via PUT /api/tasks/:id/run-profile -> stored as source: "manual"
    const manualPut = await multiRequest(`/api/tasks/${task1.id}/run-profile`, {
      method: "PUT",
      headers: { Authorization: editorAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        level: "high",
        touches: ["apps/worker/**"],
        parallelSafe: false,
        reason: "Human escalated to high",
      }),
    });
    expect(manualPut.status).toBe(200);
    const manualBody = await manualPut.json<{
      profile: { level: string; source: string; reason: string };
      resolved: {
        source: string;
        levelKey: string;
        selection: { providerInstanceId: string; model: string; options: { id: string; value: string }[] };
      };
    }>();
    expect(manualBody.profile).toMatchObject({
      level: "high",
      source: "manual",
      reason: "Human escalated to high",
    });
    expect(manualBody.resolved).toMatchObject({
      source: "profile_level",
      levelKey: "high",
      selection: {
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "high" }],
      },
    });

    // Task cards read every profile in the organisation and its levels in one request (#BIT-188)
    const listRes = await multiRequest("/api/t3/run-profiles");
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json<{
      profiles: { taskId: string; level?: string; source: string }[];
      levels: { key: string }[];
    }>();
    expect(listBody.profiles).toContainEqual(
      expect.objectContaining({ taskId: task1.id, level: "high", source: "manual" }),
    );
    expect(listBody.levels.map((l) => l.key)).toContain("high");

    // Agent update_task with runProfile must NOT overwrite the manual profile
    const agentAttempt = await multiMcpCall("update_task", {
      id: task1.id,
      runProfile: {
        level: "low",
        parallelSafe: true,
        reason: "Agent tries to downgrade",
      },
    });
    expect(agentAttempt.isError).toBeFalsy();
    const mcpGot = await multiMcpCall("get_task", { id: task1.id });
    expect(mcpGot.isError).toBeFalsy();
    expect(JSON.parse(mcpGot.text)).toMatchObject({
      runProfile: {
        level: "high",
        source: "manual",
        reason: "Human escalated to high",
      },
      resolvedModel: {
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "high" }],
        source: "profile_level",
        levelKey: "high",
      },
    });

    // Outsider cannot read or write task run profile or project run settings (404)
    expect(
      (
        await multiRequest(`/api/tasks/${task1.id}/run-profile`, {
          headers: { Authorization: outsiderAuth, "X-Bitig-Org": DEFAULT_ORGANISATION_ID },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await multiRequest(`/api/projects/${projA.id}/run-settings`, {
          headers: { Authorization: outsiderAuth, "X-Bitig-Org": DEFAULT_ORGANISATION_ID },
        })
      ).status,
    ).toBe(404);

    // 5. Removing a level in use requires a replacement key, then restore low/med/high
    await verifyLevelRemovalAndRestore(multiRequest, { hostAId: hostA.id, task1Id: task1.id });

    // 6. Launch path 1: Start in T3 button (POST /api/tasks/:id/t3-run) uses profile_level
    hostAState.toolCalls.length = 0;
    hostAState.launchThreadId = "thread-task-level";
    const launch1Res = await multiRequest(`/api/tasks/${task1.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(launch1Res.status).toBe(201);
    const launch1Body = await launch1Res.json<{ run: AgentRun }>();
    expect(launch1Body.run).toMatchObject({
      taskId: task1.id,
      model: "claude-opus-4-7",
      providerInstanceId: "prov-claude",
      modelOptions: [{ id: "effort", value: "high" }],
      modelSource: "profile_level",
      levelKey: "high",
    });
    expect(hostAState.toolCalls.find((c) => c.name === "t3_thread_launch")?.arguments).toMatchObject({
      modelSelection: {
        instanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "high" }],
      },
    });

    // 7. Launch path 2: Project default level when task has no profile
    const taskProjDefault = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: projA.id, title: "Uses project default" }),
      })
    ).json<Task>();
    hostAState.toolCalls.length = 0;
    hostAState.launchThreadId = "thread-proj-level";
    const launch2Res = await multiRequest(`/api/tasks/${taskProjDefault.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(launch2Res.status).toBe(201);
    expect((await launch2Res.json<{ run: AgentRun }>()).run).toMatchObject({
      taskId: taskProjDefault.id,
      model: "claude-opus-4-7",
      providerInstanceId: "prov-claude",
      modelOptions: [{ id: "effort", value: "medium" }],
      modelSource: "project_default_level",
      levelKey: "med",
    });
    expect(hostAState.toolCalls.find((c) => c.name === "t3_thread_launch")?.arguments).toMatchObject({
      modelSelection: {
        instanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "medium" }],
      },
    });

    // 8. Launch path 3: MCP start_t3_thread with explicit level override and child session parentTaskId
    const childTask = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: projA.id, title: "Child task", parentId: task1.id }),
      })
    ).json<Task>();
    await multiMcpCall("report_t3_git_metadata", {
      taskId: task1.id,
      runId: launch1Body.run.id,
      threadId: "thread-task-level",
      metadata: {
        branch: "bitig/T1",
        headSha: "0000000000000000000000000000000000000001",
        worktreePath: "/tmp/worktrees/t1",
        dirty: false,
      },
    });
    hostAState.toolCalls.length = 0;
    hostAState.launchThreadId = "thread-child-level";
    const mcpStartChild = await multiMcpCall("start_t3_thread", {
      taskId: childTask.id,
      parentTaskId: task1.id,
      level: "low",
    });
    expect(mcpStartChild.isError).toBeFalsy();
    const childRun = (JSON.parse(mcpStartChild.text) as { run: AgentRun }).run;
    expect(childRun).toMatchObject({
      taskId: childTask.id,
      parentTaskId: task1.id,
      model: "gpt-6-sol",
      providerInstanceId: "prov-codex",
      modelOptions: [{ id: "reasoningEffort", value: "low" }],
      modelSource: "explicit_level",
      levelKey: "low",
    });
    expect(hostAState.toolCalls.find((c) => c.name === "t3_thread_launch")?.arguments).toMatchObject({
      modelSelection: {
        instanceId: "prov-codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", value: "low" }],
      },
    });

    // 9 & 10. Unmapped level fallback and offline queued launch replay
    await verifyUnmappedAndQueuedLaunches(multiRequest, {
      hostAState,
      hostBState,
      hostBId: hostB.id,
      projAId: projA.id,
      projBId: projB.id,
    });
  });
});
