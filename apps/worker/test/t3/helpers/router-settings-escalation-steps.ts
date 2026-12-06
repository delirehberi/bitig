import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { T3TaskRunLiveResponse, Task } from "@bitig/core";
import { expect, vi } from "vitest";
import type { MockT3ServerState } from "./mock-state";
import type { createMultiHostRequests } from "./multi-host";
import { ROUTER_SECRET_TOKEN } from "./router-settings-steps";
import type { RouterCallRecord, RouterResponder } from "./router-settings-steps";

type MultiRequests = ReturnType<typeof createMultiHostRequests>;

export async function verifyRouterProtectionAndFallback(input: {
  multiRequest: MultiRequests["multiRequest"];
  multiMcpCall: MultiRequests["multiMcpCall"];
  projId: string;
  mcpTaskId: string;
  routerCalls: RouterCallRecord[];
  setResponder: (next: RouterResponder) => void;
}): Promise<Task> {
  const { multiRequest, multiMcpCall, projId, mcpTaskId, routerCalls, setResponder } = input;

  // 10. Router never overwrites an 'agent' or 'manual' profile
  await multiMcpCall("update_task", {
    id: mcpTaskId,
    runProfile: {
      level: "fast",
      touches: ["apps/cli/**"],
      parallelSafe: true,
      reason: "Agent set fast",
    },
  });
  routerCalls.length = 0;
  const suggestOverAgent = await multiRequest(`/api/tasks/${mcpTaskId}/run-profile/suggest`, {
    method: "POST",
  });
  expect(suggestOverAgent.status).toBe(200);
  expect(await suggestOverAgent.json()).toMatchObject({
    stored: false,
    profile: {
      level: "fast",
      source: "agent",
      reason: "Agent set fast",
    },
  });
  expect(routerCalls).toHaveLength(0);

  await multiRequest(`/api/tasks/${mcpTaskId}/run-profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      level: "deep",
      reason: "Human locked to deep",
    }),
  });
  const suggestOverManual = await multiMcpCall("suggest_run_profile", { taskId: mcpTaskId });
  expect(suggestOverManual.isError).toBeFalsy();
  expect(JSON.parse(suggestOverManual.text)).toMatchObject({
    stored: false,
    profile: {
      level: "deep",
      source: "manual",
      reason: "Human locked to deep",
    },
  });
  expect(routerCalls).toHaveLength(0);

  // 11. Failure, non-2xx, invalid JSON, or low confidence stores no profile so project default level ("balanced") applies
  setResponder(() => new Response("Internal Server Error", { status: 500 }));
  const fallbackTask = await (
    await multiRequest("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: projId, title: "Router fails on this task" }),
    })
  ).json<Task>();
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const failedSuggestRes = await multiRequest(`/api/tasks/${fallbackTask.id}/run-profile/suggest`, {
    method: "POST",
  });
  expect(failedSuggestRes.status).toBe(200);
  // Logged with the classification only: never the token or the response body (#BIT-208)
  expect(warnSpy).toHaveBeenCalledWith(
    "AI run-profile router returned no suggestion",
    expect.objectContaining({ taskId: fallbackTask.id, reason: "http_error", status: 500 }),
  );
  expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(ROUTER_SECRET_TOKEN);
  warnSpy.mockRestore();
  expect(await failedSuggestRes.json()).toMatchObject({
    stored: false,
    profile: null,
    suggestion: null,
    suggestionFailure: { reason: "http_error", status: 500 },
    resolved: {
      source: "project_default_level",
      levelKey: "balanced",
      selection: {
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "medium" }],
      },
    },
  });
  return fallbackTask;
}

export async function verifyNextLevelUpAndDelete(input: {
  hostAState: MockT3ServerState;
  multiRequest: MultiRequests["multiRequest"];
  multiMcpCall: MultiRequests["multiMcpCall"];
  unapprovedTaskId: string;
  fallbackTaskId: string;
  mcpTaskId: string;
}): Promise<void> {
  const { hostAState, multiRequest, multiMcpCall, unapprovedTaskId, fallbackTaskId, mcpTaskId } = input;

  // 12. Failed runs or needsHuman on a lower level offer nextLevelUp without automatic escalation
  hostAState.launchThreadId = "thread-low-failed";
  const launchLowRes = await multiRequest(`/api/tasks/${unapprovedTaskId}/t3-run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ level: "fast", workspaceStrategy: "worktree" }),
  });
  expect(launchLowRes.status).toBe(201);

  hostAState.threadStatus = "idle";
  hostAState.recentRunStatus = "failed";
  const liveFailedRes = await multiRequest(`/api/tasks/${unapprovedTaskId}/t3-run`);
  expect(liveFailedRes.status).toBe(200);
  const liveFailedBody = await liveFailedRes.json<T3TaskRunLiveResponse>();
  expect(liveFailedBody.run?.state).toBe("failed");
  expect(liveFailedBody.nextLevelUp).toMatchObject({
    key: "balanced",
    label: "Balanced",
    order: 1,
  });
  expect(hostAState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(1);

  // Also when a task sets needsHuman on level "balanced", GET /:id/run-profile and MCP get_task offer nextLevelUp: "deep"
  await multiRequest(`/api/tasks/${fallbackTaskId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ needsHuman: "Need clarification on edge case" }),
  });
  const needsHumanProfileRes = await multiRequest(`/api/tasks/${fallbackTaskId}/run-profile`);
  expect(needsHumanProfileRes.status).toBe(200);
  expect(await needsHumanProfileRes.json()).toMatchObject({
    nextLevelUp: {
      key: "deep",
      label: "Deep",
      order: 2,
    },
  });
  const mcpNeedsHumanTask = await multiMcpCall("get_task", { id: fallbackTaskId });
  expect(JSON.parse(mcpNeedsHumanTask.text)).toMatchObject({
    nextLevelUp: {
      key: "deep",
      label: "Deep",
    },
  });

  // When already on highest level ("deep"), nextLevelUp is undefined
  await multiRequest(`/api/tasks/${mcpTaskId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ needsHuman: "Already at highest level" }),
  });
  const highestProfileRes = await multiRequest(`/api/tasks/${mcpTaskId}/run-profile`);
  expect(highestProfileRes.status).toBe(200);
  expect((await highestProfileRes.json<{ nextLevelUp?: unknown }>()).nextLevelUp).toBeUndefined();

  // 13. DELETE /api/orgs/:id/ai-router clears settings and turns router off
  const delRouterRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
    method: "DELETE",
  });
  expect(delRouterRes.status).toBe(200);
  expect(await delRouterRes.json()).toMatchObject({
    orgId: DEFAULT_ORGANISATION_ID,
    hasToken: false,
    tokenStatus: "not set",
    enabled: false,
    configured: false,
  });
}
