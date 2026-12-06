import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { Project, T3HostConnectionStatus, Task } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import { createMockT3Fetch } from "./helpers/mock-server";
import type { MockT3ServerState } from "./helpers/mock-state";
import { HOST_A_MCP_URL, HOST_A_ORIGIN, createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";

describe("router profile on approval (#BIT-151)", () => {
  let hostAState: MockT3ServerState;
  let multiApp: ReturnType<typeof createApp>;
  let testClientIp: string;

  const { multiRequest, authorizeHost } = createMultiHostRequests(
    () => multiApp,
    () => testClientIp,
  );

  beforeEach(async () => {
    ({ hostAState, multiApp, testClientIp } = await createMultiHostContext());
  });

  it("stores a router profile when approving an unprofiled task and ensures a manual profile wins over the router on approval and re-suggestion (#BIT-192)", async () => {
    const ROUTER_BASE =
      "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run";
    let routerHitCount = 0;

    hostAState.remoteProjects = [{ id: "t3-proj-rtr", title: "RouterSpec", workspaceRoot: "~/www/rtr" }];
    const fetchA = createMockT3Fetch(hostAState);
    multiApp = createApp({
      t3Fetch: async (input, init) => {
        const req = input instanceof Request ? input : new Request(input, init);
        const url = new URL(req.url);
        if (url.origin === HOST_A_ORIGIN) return fetchA(input, init);
        if (req.url.startsWith(ROUTER_BASE)) {
          routerHitCount += 1;
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                response: {
                  level: "cheap",
                  effort: "low",
                  touches: ["docs/**"],
                  parallelSafe: true,
                  reason: "Router classified task as cheap docs update",
                  confidence: 0.93,
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("Unknown origin", { status: 404 });
      },
    });

    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
    const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostA = hosts[0];
    if (!hostA) {
      throw new Error("Expected connected host A");
    }

    await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        levels: [
          { key: "cheap", label: "Cheap", description: "Docs and copy", order: 0 },
          { key: "standard", label: "Standard", description: "Feature work", order: 1 },
          { key: "strong", label: "Strong", description: "Architecture", order: 2 },
        ],
        models: [
          {
            levelKey: "cheap",
            hostId: hostA.id,
            providerInstanceId: "prov-codex",
            model: "gpt-6-sol",
            options: [{ id: "reasoningEffort", value: "low" }],
          },
          {
            levelKey: "strong",
            hostId: hostA.id,
            providerInstanceId: "prov-claude",
            model: "claude-opus-4-7",
            options: [{ id: "effort", value: "high" }],
          },
        ],
      }),
    });

    await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: ROUTER_BASE,
        model: "@cf/cloudflare/clef",
        apiToken: "cf-router-token-spec",
        apiStyle: "cloudflare-run",
        enabled: true,
      }),
    });

    const proj = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Router Precedence",
          key: "RPR",
          hostId: hostA.id,
          workspaceRoot: "~/www/rtr",
        }),
      })
    ).json<Project>();

    // Case A: Approving an unprofiled task calls the router and stores source: "router",
    // then setting a manual profile overrides the router profile and wins on launch & re-suggestion.
    const taskA = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Update docs page",
          pendingApproval: true,
        }),
      })
    ).json<Task>();

    const approveARes = await multiRequest(`/api/tasks/${taskA.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pendingApproval: null }),
    });
    expect(approveARes.status).toBe(200);
    expect(routerHitCount).toBe(1);

    const routerProfileRes = await (
      await multiRequest(`/api/tasks/${taskA.id}/run-profile`)
    ).json<{
      profile: { level: string; source: string; touches: string[]; confidence: number };
      resolved: { levelKey: string; profileSource: string; selection: { model: string } };
    }>();
    expect(routerProfileRes.profile).toMatchObject({
      level: "cheap",
      touches: ["docs/**"],
      source: "router",
      confidence: 0.93,
    });
    expect(routerProfileRes.resolved).toMatchObject({
      levelKey: "cheap",
      profileSource: "router",
      selection: { model: "gpt-6-sol" },
    });

    // Human overrides with a manual profile -> manual profile wins over router
    const manualOverrideRes = await multiRequest(`/api/tasks/${taskA.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        level: "strong",
        effort: "high",
        touches: ["apps/worker/**"],
        parallelSafe: false,
        reason: "Human escalated to strong",
      }),
    });
    expect(manualOverrideRes.status).toBe(200);
    expect(await manualOverrideRes.json()).toMatchObject({
      profile: {
        level: "strong",
        effort: "high",
        touches: ["apps/worker/**"],
        parallelSafe: false,
        source: "manual",
      },
      resolved: {
        levelKey: "strong",
        profileSource: "manual",
        selection: {
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "high" }],
        },
      },
    });

    // Case B: A task that already has a manual profile before approval is never overwritten when approved
    const taskB = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Pre-profiled manual task",
          pendingApproval: true,
        }),
      })
    ).json<Task>();
    await multiRequest(`/api/tasks/${taskB.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        level: "strong",
        touches: ["packages/core/**"],
        parallelSafe: true,
        reason: "Manual choice before approval",
      }),
    });

    const approveBRes = await multiRequest(`/api/tasks/${taskB.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pendingApproval: null }),
    });
    expect(approveBRes.status).toBe(200);
    expect(routerHitCount).toBe(1); // Router was not even called because manual profile already existed

    const taskBProfile = await (
      await multiRequest(`/api/tasks/${taskB.id}/run-profile`)
    ).json<{ profile: { level: string; source: string; reason: string } }>();
    expect(taskBProfile.profile).toMatchObject({
      level: "strong",
      source: "manual",
      reason: "Manual choice before approval",
    });
  });
});
