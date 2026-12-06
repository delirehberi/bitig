import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { AgentRun, Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { MockT3ServerState } from "./mock-state";
import type { createMultiHostRequests } from "./multi-host";
import { buildLowMedHighLevelsPayload } from "./run-levels-steps";

type MultiRequest = ReturnType<typeof createMultiHostRequests>["multiRequest"];

export async function verifyLevelRemovalAndRestore(
  multiRequest: MultiRequest,
  input: { hostAId: string; task1Id: string },
): Promise<void> {
  // 5. Removing a level in use requires a replacement key
  const removeWithoutReplacement = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      levels: [
        { key: "low", label: "Low", description: "Small edits", order: 0 },
        { key: "med", label: "Medium", description: "Standard features", order: 1 },
      ],
      models: [],
    }),
  });
  expect(removeWithoutReplacement.status).toBe(400);

  // Removing with replacementKey migrates references and succeeds, then restore "high" for launch tests
  const removeWithReplacement = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      levels: [
        { key: "low", label: "Low", description: "Small edits", order: 0 },
        { key: "med", label: "Medium", description: "Standard features", order: 1 },
      ],
      models: [],
      replacementKeys: { high: "med" },
    }),
  });
  expect(removeWithReplacement.status).toBe(200);
  const migratedProfile = await (
    await multiRequest(`/api/tasks/${input.task1Id}/run-profile`)
  ).json<{ profile: { level: string } }>();
  expect(migratedProfile.profile.level).toBe("med");

  // Restore low/med/high and set task1 back to high
  await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildLowMedHighLevelsPayload(input.hostAId)),
  });
  await multiRequest(`/api/tasks/${input.task1Id}/run-profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ level: "high" }),
  });
}

export async function verifyUnmappedAndQueuedLaunches(
  multiRequest: MultiRequest,
  input: {
    hostAState: MockT3ServerState;
    hostBState: MockT3ServerState;
    hostBId: string;
    projAId: string;
    projBId: string;
  },
): Promise<void> {
  const { hostAState, hostBState, hostBId, projAId, projBId } = input;

  // 9. Launch path 4: Unmapped level on target host falls back to next rule and records skippedReason
  await multiRequest(`/api/projects/${projBId}/run-settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ defaultRunLevel: "med" }),
  });
  const taskUnmapped = await (
    await multiRequest("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: projBId, title: "Low on Host B" }),
    })
  ).json<Task>();
  await multiRequest(`/api/tasks/${taskUnmapped.id}/run-profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ level: "low" }),
  });

  hostBState.toolCalls.length = 0;
  hostBState.launchThreadId = "thread-fallback-b";
  const fallbackRes = await multiRequest(`/api/tasks/${taskUnmapped.id}/t3-run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceStrategy: "worktree" }),
  });
  expect(fallbackRes.status).toBe(201);
  const fallbackRun = (await fallbackRes.json<{ run: AgentRun }>()).run;
  expect(fallbackRun).toMatchObject({
    taskId: taskUnmapped.id,
    hostId: hostBId,
    model: "claude-opus-4-7",
    providerInstanceId: "prov-claude",
    modelOptions: [{ id: "effort", value: "medium" }],
    modelSource: "project_default_level",
    levelKey: "med",
  });
  expect(fallbackRun.skippedReason).toContain('Level "low" (profile_level) has no model mapped');

  // 10. Launch path 5: Queued launch (when host is offline) preserves resolved selection & options on replay
  const taskQueued = await (
    await multiRequest("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: projAId, title: "Queued launch with level" }),
    })
  ).json<Task>();
  hostAState.failMcpConnection = true;
  const queuedRes = await multiRequest(`/api/tasks/${taskQueued.id}/t3-run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ level: "high", workspaceStrategy: "worktree" }),
  });
  expect(queuedRes.status).toBe(201);
  const queuedRun = (await queuedRes.json<{ run: AgentRun; queued: boolean }>()).run;
  expect(queuedRun).toMatchObject({
    taskId: taskQueued.id,
    state: "queued",
    model: "claude-opus-4-7",
    providerInstanceId: "prov-claude",
    modelOptions: [{ id: "effort", value: "high" }],
    modelSource: "explicit_level",
    levelKey: "high",
  });

  // Reconnect Host A and trigger reconciliation via GET /api/t3/runs -> dispatches queued launch with options
  hostAState.failMcpConnection = false;
  hostAState.toolCalls.length = 0;
  hostAState.launchThreadId = "thread-replayed-high";
  const replayRes = await multiRequest("/api/t3/runs");
  expect(replayRes.status).toBe(200);
  expect(hostAState.toolCalls.find((c) => c.name === "t3_thread_launch")?.arguments).toMatchObject({
    modelSelection: {
      instanceId: "prov-claude",
      model: "claude-opus-4-7",
      options: [{ id: "effort", value: "high" }],
    },
  });
  const replayedStored = await new T3D1Store(env.DB).getAgentRunByTaskId(taskQueued.id);
  expect(replayedStored).toMatchObject({
    threadId: "thread-replayed-high",
    model: "claude-opus-4-7",
    providerInstanceId: "prov-claude",
    modelOptions: [{ id: "effort", value: "high" }],
    modelSource: "explicit_level",
    levelKey: "high",
  });
}
