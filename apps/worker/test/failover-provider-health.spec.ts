import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ORGANISATION_ID,
  defaultIdGenerator,
  type OrganisationRole,
  type T3ProviderHealthResponse,
  type T3ResumeRunResponse,
  type T3TaskRunLiveResponse,
} from "@bitig/core";
import { D1AccessTokenStore, D1OrganisationStore, D1Storage, D1UserStore, T3D1Store } from "@bitig/storage-d1";
import { createApp } from "../src/index";
import { sha256Hex } from "../src/auth-crypto";
import { encryptT3Token } from "../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { HOUR_MS } from "./helpers/failover-continuation";

describe("manual Resume now, Continue on, and provider health endpoints (#BIT-301)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.prepare("DELETE FROM agent_runs").run();
    await env.DB.prepare("DELETE FROM project_t3_threads").run();
    await env.DB.prepare("DELETE FROM t3_connections").run();
    await env.DB.prepare("DELETE FROM provider_health").run();
    await env.DB.prepare("DELETE FROM model_levels").run();
    await env.DB.prepare("DELETE FROM host_provider_orders").run();
  });

  it("exposes provider health list to members, restricts Clear to owners, and serves resume/continue routes", async () => {
    const storage = new D1Storage(env.DB);
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();
    const encrypted = await encryptT3Token("t3-token-301", TEST_T3_ENCRYPTION_KEY);
    const host = await store.saveConnection({
      id: "host-route-301",
      orgId: DEFAULT_ORGANISATION_ID,
      label: "Primary Mac",
      mcpUrl: "https://t3.example.test/mcp",
      issuer: "https://t3.example.test",
      clientId: "client-301",
      encryptedAccessToken: encrypted.ciphertext,
      tokenIv: encrypted.iv,
      scope: "mcp:tools",
      expiresAt: now + 24 * HOUR_MS,
      now,
    });

    const project = await storage.createProject({ name: `Failover Routes ${defaultIdGenerator()}` });
    const created = await storage.saveTask({ projectId: project.id, title: "Route failover test" });
    await env.DB.prepare("UPDATE tasks SET pending_approval = 0, status = 'in_progress' WHERE id = ?")
      .bind(created.id)
      .run();

    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: created.id,
      hostId: host.id,
      t3ProjectId: "t3-proj-1",
      threadId: "thread-route-1",
      state: "limited",
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      levelKey: "strong",
      workspaceStrategy: "worktree",
      startedAt: now - 60_000,
      updatedAt: now - 5_000,
    });
    await env.DB.prepare("UPDATE agent_runs SET resume_at = ?, provider_history = ? WHERE task_id = ?")
      .bind(
        now + 2 * HOUR_MS,
        JSON.stringify([
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus",
            levelKey: "strong",
            startedAt: new Date(now - 60_000).toISOString(),
            leftAt: new Date(now - 5_000).toISOString(),
            leftReason: "usage_limit",
          },
        ]),
        created.id,
      )
      .run();
    await store.providerFailover.setModelLevel({
      hostId: host.id,
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now,
    });
    await store.providerFailover.setModelLevel({
      hostId: host.id,
      providerInstanceId: "codex",
      model: "gpt-codex",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now,
    });
    await store.providerFailover.recordProviderHealth({
      hostId: host.id,
      providerInstanceId: "claudeAgent",
      status: "limited",
      untilSource: "parsed",
      reason: "Claude usage limit",
      until: now + 2 * HOUR_MS,
      now,
    });
    await store.providerFailover.recordProviderHealth({
      hostId: host.id,
      providerInstanceId: "codex",
      status: "degraded",
      untilSource: "default",
      reason: "Temporary 503 error",
      until: now + 15 * 60_000,
      now,
    });

    async function memberAuthHeader(role: OrganisationRole): Promise<string> {
      const user = await new D1UserStore(env.DB).create({
        email: `${role}-${defaultIdGenerator()}@bitig.test`,
        username: `${role}${String(Date.now())}${String(Math.floor(Math.random() * 1000))}`,
        displayName: `Org ${role}`,
      });
      await new D1OrganisationStore(env.DB).addMember(DEFAULT_ORGANISATION_ID, user.id, role);
      const rawToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
      await new D1AccessTokenStore(env.DB).create({
        userId: user.id,
        orgId: DEFAULT_ORGANISATION_ID,
        name: `${role} token`,
        tokenHash: await sha256Hex(rawToken),
        prefix: rawToken.slice(0, 8),
      });
      return `Bearer ${rawToken}`;
    }

    const mcpToolCalls: string[] = [];
    const mockT3Fetch: typeof fetch = (_input, init) => {
      const rawBody = typeof init?.body === "string" ? init.body : "{}";
      const parsed = JSON.parse(rawBody) as {
        id?: string | number;
        method?: string;
        params?: { name?: string };
      };
      if (parsed.method === "initialize") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: parsed.id,
              result: {
                protocolVersion: "2025-03-26",
                capabilities: {},
                serverInfo: { name: "t3-mock", version: "1.0.0" },
              },
            }),
            { headers: { "Content-Type": "application/json", "Mcp-Session-Id": "sess-301" } },
          ),
        );
      }
      if (parsed.method === "notifications/initialized") {
        return Promise.resolve(new Response(null, { status: 202 }));
      }
      const toolName = parsed.params?.name ?? "";
      mcpToolCalls.push(toolName);
      let payload: Record<string, unknown> = { ok: true };
      if (toolName === "t3_thread_read") {
        payload = {
          thread: {
            id: "thread-route-1",
            status: "failed",
            modelSelection: { instanceId: "claudeAgent", model: "claude-opus" },
          },
          recentRuns: [{ id: "r1", status: "failed" }],
          pendingRequestIds: [],
        };
      } else if (toolName === "orchestrator_capabilities") {
        payload = { providers: [] };
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      );
    };

    const app = createApp({ t3Fetch: mockT3Fetch });
    const req = (path: string, init?: RequestInit, auth = TEST_AUTH_HEADER): Promise<Response> => {
      const headers = new Headers(init?.headers);
      headers.set("Authorization", auth);
      return Promise.resolve(app.request(`https://bitig.test${path}`, { ...init, headers }, env));
    };

    const editorAuth = await memberAuthHeader("editor");
    const viewerAuth = await memberAuthHeader("viewer");

    // Members can read provider health, but only owners can clear it.
    const healthRes = await req("/api/t3/provider-health", undefined, viewerAuth);
    expect(healthRes.status).toBe(200);
    const healthBody = await healthRes.json<T3ProviderHealthResponse>();
    expect(healthBody.entries).toHaveLength(2);

    expect((await req(`/api/t3/hosts/${host.id}/provider-health/codex`, { method: "DELETE" }, editorAuth)).status).toBe(
      403,
    );
    expect((await req(`/api/t3/hosts/${host.id}/provider-health/codex`, { method: "DELETE" }, viewerAuth)).status).toBe(
      403,
    );

    // Live run status includes continueOptions for paused runs.
    const liveRes = await req(`/api/tasks/${created.id}/t3-run`);
    expect(liveRes.status).toBe(200);
    const liveBody = await liveRes.json<T3TaskRunLiveResponse>();
    expect(liveBody.continueOptions?.map((opt) => opt.model)).toEqual(["claude-opus", "gpt-codex"]);
    expect(liveBody.continueOptions?.every((opt) => !opt.available)).toBe(true);

    // Resume now fails cleanly while both providers are limited/degraded.
    const resumeBlocked = await req(`/api/tasks/${created.id}/t3-run/resume`, { method: "POST" });
    expect(resumeBlocked.status).toBe(200);
    const resumeBlockedBody = await resumeBlocked.json<T3ResumeRunResponse>();
    expect(resumeBlockedBody.resumed).toBe(false);
    expect(resumeBlockedBody.run?.state).toBe("limited");

    // Owner clears codex health -> 204, and Resume now succeeds on codex.
    const clearRes = await req(`/api/t3/hosts/${host.id}/provider-health/codex`, { method: "DELETE" });
    expect(clearRes.status).toBe(204);

    const resumeOk = await req(`/api/tasks/${created.id}/t3-run/resume`, { method: "POST" });
    expect(resumeOk.status).toBe(200);
    const resumeOkBody = await resumeOk.json<T3ResumeRunResponse>();
    expect(resumeOkBody.resumed).toBe(true);
    expect(resumeOkBody.run).toMatchObject({
      state: "working",
      providerInstanceId: "codex",
      model: "gpt-codex",
    });
    expect(mcpToolCalls).toContain("t3_thread_configure");
    expect(mcpToolCalls).toContain("t3_thread_send");

    // Put run into stopped state and test Continue on route + 400 rejection for unconfirmed model.
    await store.updateAgentRunState(created.id, { state: "stopped", now: now + 10_000 });
    const badContinue = await req(`/api/tasks/${created.id}/t3-run/continue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selection: { providerInstanceId: "codex", model: "unconfirmed-model" } }),
    });
    expect(badContinue.status).toBe(400);

    const goodContinue = await req(`/api/tasks/${created.id}/t3-run/continue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selection: { providerInstanceId: "claudeAgent", model: "claude-opus" } }),
    });
    expect(goodContinue.status).toBe(200);
    const goodContinueBody = await goodContinue.json<T3TaskRunLiveResponse>();
    expect(goodContinueBody.run).toMatchObject({
      state: "working",
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
    });
  });
});
