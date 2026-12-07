import type { AgentRun, Project, T3HostConnectionStatus, Task, UmbrellaChildrenStatusResponse } from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import { HttpRunProfileRouter } from "../../src/t3/router";
import { TEST_AUTH_HEADER } from "../constants";
import { BASE_URL } from "./helpers/constants";
import type { MockT3ServerState } from "./helpers/mock-state";
import { HOST_A_MCP_URL, createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";

describe("AI router classification and legacy hierarchy (#BIT-151)", () => {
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

  it("classifies every reason the AI router gives no suggestion (#BIT-208)", async () => {
    const endpoint = "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run";
    const levels = [
      {
        key: "nano",
        label: "Nano",
        description: "Tiny",
        order: 0,
        selection: {
          providerInstanceId: "prov-codex",
          model: "gpt-6-sol",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
      },
      {
        key: "architect",
        label: "Architect",
        description: "Hard",
        order: 1,
        selection: {
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "high" }],
        },
      },
    ];
    const context = { levels };
    const task = { title: "Classify failures" };
    const respondWith =
      (body: unknown, status = 200): typeof fetch =>
      () =>
        Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
    const routerWith = (
      fetchFn: typeof fetch,
      overrides: { baseUrl?: string; apiToken?: string; enabled?: boolean; model?: string; timeoutMs?: number } = {},
    ) =>
      new HttpRunProfileRouter({
        baseUrl: overrides.baseUrl ?? endpoint,
        model: overrides.model ?? "@cf/cloudflare/clef",
        apiToken: overrides.apiToken ?? "token",
        enabled: overrides.enabled ?? true,
        fetchFn,
        ...(overrides.timeoutMs !== undefined ? { timeoutMs: overrides.timeoutMs } : {}),
      });
    const validPayload = {
      success: true,
      result: {
        response: { level: "nano", touches: ["README.md"], parallelSafe: true, reason: "Doc fix", confidence: 0.9 },
      },
    };

    expect(await routerWith(respondWith(validPayload), { enabled: false }).suggest(task, context)).toEqual({
      ok: false,
      failure: { reason: "router_disabled" },
    });
    expect(await routerWith(respondWith(validPayload), { apiToken: "" }).suggest(task, context)).toEqual({
      ok: false,
      failure: { reason: "no_token" },
    });
    expect(await routerWith(respondWith(validPayload), { baseUrl: "" }).suggest(task, context)).toEqual({
      ok: false,
      failure: { reason: "not_configured" },
    });
    expect(
      await routerWith(respondWith(validPayload), { baseUrl: "http://insecure.example.com" }).suggest(task, context),
    ).toEqual({ ok: false, failure: { reason: "invalid_endpoint" } });
    expect(await routerWith(respondWith(validPayload)).suggest(task, { levels: [] })).toEqual({
      ok: false,
      failure: { reason: "no_run_levels" },
    });
    expect(await routerWith(respondWith("upstream down", 503)).suggest(task, context)).toEqual({
      ok: false,
      // `detail` is the truncated response body, kept for server logs only (#BIT-210).
      failure: { reason: "http_error", status: 503, detail: "upstream down" },
    });
    expect(
      await routerWith(
        async (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new Error("aborted"));
            });
          }),
        { timeoutMs: 1 },
      ).suggest(task, context),
    ).toEqual({ ok: false, failure: { reason: "timeout" } });
    const cancelled = new AbortController();
    cancelled.abort();
    expect(await routerWith(respondWith(validPayload)).suggest(task, { ...context, signal: cancelled.signal })).toEqual(
      {
        ok: false,
        failure: { reason: "aborted" },
      },
    );
    expect(await routerWith(() => Promise.reject(new TypeError("fetch failed"))).suggest(task, context)).toEqual({
      ok: false,
      failure: { reason: "network_error" },
    });
    expect(await routerWith(respondWith("<html>not json</html>")).suggest(task, context)).toEqual({
      ok: false,
      failure: { reason: "bad_response_shape" },
    });
    expect(
      await routerWith(respondWith({ success: true, result: { response: "not json at all" } })).suggest(task, context),
    ).toEqual({ ok: false, failure: { reason: "bad_response_shape" } });
    expect(
      await routerWith(respondWith({ success: true, result: { response: { level: "nano" } } })).suggest(task, context),
    ).toEqual({ ok: false, failure: { reason: "validation_failed", field: "touches" } });
    expect(
      await routerWith(
        respondWith({ success: true, result: { response: { ...validPayload.result.response, extra: "x" } } }),
      ).suggest(task, context),
    ).toEqual({ ok: false, failure: { reason: "validation_failed", field: "unexpectedKey" } });
    const aboveMinimumConfidence = await routerWith(
      respondWith({ success: true, result: { response: { ...validPayload.result.response, confidence: 0.6 } } }),
    ).suggest(task, context);
    expect(aboveMinimumConfidence).toMatchObject({ ok: true, suggestion: { level: "nano", confidence: 0.6 } });
  });

  it("supports HIERARCHY_MODE=legacy rollback and keeps active legacy umbrella runs working after flipping to explicit (#BIT-195)", async () => {
    hostAState.remoteProjects = [{ id: "t3-proj-leg", title: "LegacySpec", workspaceRoot: "~/www/legacy" }];
    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
    const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostA = hosts[0];
    if (!hostA) throw new Error("Expected Host A");

    const legacyEnv = { ...env, HIERARCHY_MODE: "legacy" };
    function legacyRequest(path: string, init?: RequestInit): Promise<Response> {
      const headers = new Headers(init?.headers);
      if (!headers.has("Authorization")) headers.set("Authorization", TEST_AUTH_HEADER);
      if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", testClientIp);
      return Promise.resolve(multiApp.request(`${BASE_URL}${path}`, { ...init, headers }, legacyEnv));
    }

    const healthLegacy = await (await legacyRequest("/health")).json<{ hierarchyMode: string }>();
    expect(healthLegacy.hierarchyMode).toBe("legacy");

    const proj = await (
      await legacyRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Legacy Project",
          key: "LEG",
          hostId: hostA.id,
          workspaceRoot: "~/www/legacy",
        }),
      })
    ).json<Project>();

    const umbrella = await (
      await legacyRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: proj.id, title: "Legacy umbrella" }),
      })
    ).json<Task>();

    // Inferred legacy child via reverse dependsOn only (no parentId)
    const legacyChild = await (
      await legacyRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Legacy child",
          dependsOn: [umbrella.id],
        }),
      })
    ).json<Task>();

    hostAState.launchThreadIds = ["thread-leg-umb", "thread-leg-child"];
    const startUmbRes = await legacyRequest(`/api/tasks/${umbrella.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(startUmbRes.status).toBe(201);
    const umbRun = (await startUmbRes.json<{ run: AgentRun }>()).run;
    expect(umbRun.hierarchyMode).toBe("legacy");

    const mcpLegacyCall = async (name: string, args: Record<string, unknown>) => {
      const res = await legacyRequest("/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      const raw = await res.text();
      const dataLine = raw.split("\n").find((l) => l.startsWith("data: "));
      return JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
        result?: { isError?: boolean; content?: { text?: string }[] };
      };
    };

    await mcpLegacyCall("report_t3_git_metadata", {
      taskId: "LEG-1",
      runId: umbRun.id,
      threadId: "thread-leg-umb",
      metadata: {
        branch: "bitig/LEG-1",
        headSha: "1000000000000000000000000000000000000001",
        worktreePath: "/tmp/worktrees/leg-1",
        dirty: false,
      },
    });

    // Start ready children in legacy mode -> succeeds despite dependsOn: [umbrella.id] and no parentId
    const batchRes = await mcpLegacyCall("start_ready_children", { parentTaskId: "LEG-1" });
    expect(batchRes.result?.isError).toBeFalsy();
    const batchBody = JSON.parse(batchRes.result?.content?.[0]?.text ?? "{}") as {
      started: { taskId: string }[];
    };
    expect(batchBody.started.map((s) => s.taskId)).toEqual([legacyChild.id]);

    // Now flip back to explicit mode (multiRequest uses default env HIERARCHY_MODE="explicit").
    // The active legacy umbrella still completes its handback cleanly!
    const childrenStatusAfterFlip = await (
      await multiRequest(`/api/tasks/${umbrella.id}/children`)
    ).json<UmbrellaChildrenStatusResponse>();
    expect(childrenStatusAfterFlip.children.map((c) => c.taskId)).toEqual([legacyChild.id]);

    const completeRes = await multiRequest(`/api/tasks/${legacyChild.id}/complete`, { method: "POST" });
    expect(completeRes.status).toBe(200);
    expect(hostAState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(true);
  });
});
