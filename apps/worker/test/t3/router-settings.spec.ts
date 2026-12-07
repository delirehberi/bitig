import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { Project, Task } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import type { MockT3ServerState } from "./helpers/mock-state";
import { createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";
import {
  verifyNextLevelUpAndDelete,
  verifyRouterProtectionAndFallback,
} from "./helpers/router-settings-escalation-steps";
import {
  ROUTER_OPENAI_BASE,
  createRouterFetchApp,
  requireFirstRouterCall,
  setupRouterOrgAndHosts,
  verifyRouterSettingsCrudAndSecurity,
} from "./helpers/router-settings-steps";

describe("AI router settings (#BIT-151)", () => {
  let hostAState: MockT3ServerState;
  let multiApp: ReturnType<typeof createApp>;
  let testClientIp: string;

  const { multiRequest, authorizeHost, multiMcpCall } = createMultiHostRequests(
    () => multiApp,
    () => testClientIp,
  );

  beforeEach(async () => {
    ({ hostAState, multiApp, testClientIp } = await createMultiHostContext());
  });

  it("manages per-org AI router settings (owners only, token encryption & masking, org isolation), runs router on task approval and on-demand (REST & MCP), falls back on failure, and offers nextLevelUp on failed or needsHuman runs (#BIT-187)", async () => {
    const { app, routerCalls, setResponder, resetResponder } = createRouterFetchApp(hostAState);
    multiApp = app;

    const { hostA, viewerAuth, editorAuth, outsiderAuth } = await setupRouterOrgAndHosts({
      multiRequest,
      authorizeHost,
    });

    await verifyRouterSettingsCrudAndSecurity({
      multiRequest,
      viewerAuth,
      editorAuth,
      outsiderAuth,
      routerCalls,
      setResponder,
      resetResponder,
    });

    // 7. Create project with defaultRunLevel: "balanced" and serialPaths
    const proj = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Router Project", key: "RTR" }),
      })
    ).json<Project>();
    await multiRequest(`/api/t3/mappings/${proj.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: hostA.id, t3ProjectId: "t3-proj-a", t3ProjectTitle: "AppA" }),
    });
    await multiRequest(`/api/projects/${proj.id}/run-settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        defaultRunLevel: "balanced",
        serialPaths: ["packages/storage-d1/migrations/**"],
      }),
    });

    // 8. Create an unapproved task with comments & attachments; approving it triggers router automatically!
    // Verify comments and attachments are NEVER sent to the router endpoint.
    const unapprovedTask = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Add helper in core",
          description: "Add a small string helper to packages/core",
          checklist: [{ text: "Write helper", done: false }],
          labels: ["core"],
          pendingApproval: true,
        }),
      })
    ).json<Task>();

    await multiRequest(`/api/tasks/${unapprovedTask.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "SENSITIVE_COMMENT_CONTENT_DO_NOT_SEND_TO_ROUTER",
        author: "emre",
      }),
    });
    await multiRequest(`/api/tasks/${unapprovedTask.id}/attachments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "secret-notes.md",
        content: "SENSITIVE_ATTACHMENT_CONTENT_DO_NOT_SEND_TO_ROUTER",
      }),
    });

    routerCalls.length = 0;
    const approveRes = await multiRequest(`/api/tasks/${unapprovedTask.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pendingApproval: null }),
    });
    expect(approveRes.status).toBe(200);

    // Router was called exactly once on approval
    expect(routerCalls).toHaveLength(1);
    const sentPayloadStr = JSON.stringify(requireFirstRouterCall(routerCalls).body);
    expect(sentPayloadStr).not.toContain("SENSITIVE_COMMENT_CONTENT_DO_NOT_SEND_TO_ROUTER");
    expect(sentPayloadStr).not.toContain("SENSITIVE_ATTACHMENT_CONTENT_DO_NOT_SEND_TO_ROUTER");
    expect(sentPayloadStr).not.toContain("secret-notes.md");
    expect(sentPayloadStr).not.toContain("gpt-6-sol");
    expect(sentPayloadStr).not.toContain("claude-opus-4-7");
    expect(sentPayloadStr).toContain("packages/storage-d1/migrations/**");

    // Profile is stored with source: "router", level: "fast", effort: "low", and resolved model reflects effort
    const profileAfterApprove = await (
      await multiRequest(`/api/tasks/${unapprovedTask.id}/run-profile`)
    ).json<{
      profile: {
        level: string;
        effort: string;
        touches: string[];
        parallelSafe: boolean;
        source: string;
        reason: string;
        confidence: number;
      };
      resolved: {
        source: string;
        levelKey: string;
        profileSource: string;
        selection: { providerInstanceId: string; model: string; options: { id: string; value: string }[] };
      };
      routerEnabled: boolean;
    }>();
    expect(profileAfterApprove.routerEnabled).toBe(true);
    expect(profileAfterApprove.profile).toMatchObject({
      level: "fast",
      effort: "low",
      touches: ["packages/core/src/**"],
      parallelSafe: true,
      source: "router",
      reason: "Scoped update inside packages/core.",
      confidence: 0.91,
    });
    expect(profileAfterApprove.resolved).toMatchObject({
      source: "profile_level",
      levelKey: "fast",
      profileSource: "router",
      selection: {
        providerInstanceId: "prov-codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", value: "low" }],
      },
    });

    // 9. Switch org AI router to OpenAI style and test on-demand POST /api/tasks/:id/run-profile/suggest and MCP suggest_run_profile
    await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: ROUTER_OPENAI_BASE,
        model: "@cf/cloudflare/clef",
        apiStyle: "openai",
        enabled: true,
      }),
    });
    setResponder(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    level: "balanced",
                    effort: "high",
                    touches: ["apps/worker/src/**"],
                    parallelSafe: false,
                    reason: "Touches worker routes and middleware.",
                    confidence: 0.87,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    routerCalls.length = 0;
    const onDemandRes = await multiRequest(`/api/tasks/${unapprovedTask.id}/run-profile/suggest`, {
      method: "POST",
      headers: { Authorization: editorAuth },
    });
    expect(onDemandRes.status).toBe(200);
    const onDemandBody = await onDemandRes.json<{
      stored: boolean;
      profile: { level: string; effort: string; source: string };
      resolved: { selection: { model: string; options: { id: string; value: string }[] } };
    }>();
    expect(onDemandBody.stored).toBe(true);
    expect(onDemandBody.profile).toMatchObject({
      level: "balanced",
      effort: "high",
      source: "router",
    });
    expect(onDemandBody.resolved.selection).toEqual({
      providerInstanceId: "prov-claude",
      model: "claude-opus-4-7",
      options: [{ id: "effort", value: "high" }],
    });
    expect(routerCalls).toHaveLength(1);
    expect(requireFirstRouterCall(routerCalls).url).toBe(`${ROUTER_OPENAI_BASE}/chat/completions`);

    // MCP suggest_run_profile also works on a new task
    const mcpTask = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: proj.id, title: "MCP router task" }),
      })
    ).json<Task>();
    const mcpSuggest = await multiMcpCall("suggest_run_profile", { taskId: mcpTask.id });
    expect(mcpSuggest.isError).toBeFalsy();
    expect(JSON.parse(mcpSuggest.text)).toMatchObject({
      stored: true,
      routerEnabled: true,
      profile: {
        level: "balanced",
        effort: "high",
        source: "router",
      },
    });

    // 10 & 11. Never overwrites agent/manual profiles; falls back cleanly on router failure
    const fallbackTask = await verifyRouterProtectionAndFallback({
      multiRequest,
      multiMcpCall,
      projId: proj.id,
      mcpTaskId: mcpTask.id,
      routerCalls,
      setResponder,
    });

    // 12 & 13. nextLevelUp suggestions on failed/needsHuman runs and DELETE /ai-router
    await verifyNextLevelUpAndDelete({
      hostAState,
      multiRequest,
      multiMcpCall,
      unapprovedTaskId: unapprovedTask.id,
      fallbackTaskId: fallbackTask.id,
      mcpTaskId: mcpTask.id,
    });
  });
});
