import type {
  AgentRun,
  Project,
  T3ConnectionStatus,
  T3ModelCapability,
  T3ProjectMapping,
  T3RemoteProject,
  Task,
} from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { resolveT3OAuthScope } from "../../src/t3/client";
import { decryptT3Token, encryptT3Token } from "../../src/t3/crypto";
import { TEST_T3_ENCRYPTION_KEY } from "../constants";
import { BASE_URL, T3_MCP_URL } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: OAuth connection, mappings and launch gates", () => {
  let mockState: MockT3ServerState;
  let app: T3TestContext["app"];
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, app, request, connectT3Host } = await createT3TestContext());
  });

  it("encrypts and decrypts T3 tokens with AES-256-GCM and a fresh IV", async () => {
    const first = await encryptT3Token("secret-token-123", TEST_T3_ENCRYPTION_KEY);
    const second = await encryptT3Token("secret-token-123", TEST_T3_ENCRYPTION_KEY);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(await decryptT3Token(first, TEST_T3_ENCRYPTION_KEY)).toBe("secret-token-123");
    expect(await decryptT3Token(second, TEST_T3_ENCRYPTION_KEY)).toBe("secret-token-123");
  });

  it("completes the OAuth PKCE flow, encrypts the token in D1, warns when <5 days left, and disconnects", async () => {
    mockState.expiresInSeconds = 3 * 24 * 60 * 60; // 3 days -> expiringSoon: true
    await connectT3Host();

    // Verify raw D1 row does not contain the plaintext token
    const rawRow = await env.DB.prepare(
      "SELECT encrypted_access_token, token_iv FROM t3_connections WHERE id = 'default'",
    ).first<{
      encrypted_access_token: string;
      token_iv: string;
    }>();
    expect(rawRow).toBeTruthy();
    expect(rawRow?.encrypted_access_token).not.toContain("t3-secret-bearer-token-value");
    expect(
      await decryptT3Token(
        {
          ciphertext: rawRow?.encrypted_access_token ?? "",
          iv: rawRow?.token_iv ?? "",
        },
        TEST_T3_ENCRYPTION_KEY,
      ),
    ).toBe("t3-secret-bearer-token-value");

    const statusRes = await request("/api/t3/connection");
    expect(statusRes.status).toBe(200);
    const status = await statusRes.json<T3ConnectionStatus>();
    expect(status.connected).toBe(true);
    expect(status.mcpUrl).toBe(T3_MCP_URL);
    expect(status.expiringSoon).toBe(true);
    expect(status.expired).toBe(false);

    // Reusing the same OAuth state is rejected
    const replayRes = await app.request(
      `${BASE_URL}/api/t3/oauth/callback?code=auth-code-xyz&state=already-used`,
      { method: "GET" },
      env,
    );
    expect(replayRes.status).toBe(400);

    // Disconnect
    const delRes = await request("/api/t3/connection", { method: "DELETE" });
    expect(delRes.status).toBe(204);

    const afterDel = await (await request("/api/t3/connection")).json<T3ConnectionStatus>();
    expect(afterDel.connected).toBe(false);
  });

  it("lists remote T3 projects and manages read-only project mappings without calling project mutation tools", async () => {
    await connectT3Host();

    const projRes = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    });
    const project = await projRes.json<Project>();

    const remoteRes = await request("/api/t3/projects");
    expect(remoteRes.status).toBe(200);
    const { projects: remoteProjects } = await remoteRes.json<{ projects: T3RemoteProject[] }>();
    expect(remoteProjects).toEqual([
      {
        id: "t3-proj-bitig",
        title: "bitig",
        displayName: "Bitig Workspace",
        workspaceRoot: "/home/delirehberi/www/bitig",
      },
    ]);

    const capRes = await request("/api/t3/capabilities");
    expect(capRes.status).toBe(200);
    const { capabilities } = await capRes.json<{ capabilities: T3ModelCapability[] }>();
    expect(capabilities).toEqual([
      {
        providerInstanceId: "prov-claude",
        driverKind: "claude",
        displayName: "Claude Code",
        model: "claude-opus-4-7",
        label: "Claude Opus 4.7",
        options: [
          { id: "effort", values: ["low", "medium", "high"], default: "medium" },
          { id: "fastMode", values: [false, true] },
        ],
      },
      {
        providerInstanceId: "prov-codex",
        driverKind: "codex",
        displayName: "Codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", values: ["low", "high"], default: "low" }],
      },
    ]);

    // The model list is cached: a second request does not call orchestrator_capabilities again
    const capCalls = (): number =>
      mockState.toolCalls.filter((call) => call.name === "orchestrator_capabilities").length;
    expect(capCalls()).toBe(1);
    const cachedRes = await request("/api/t3/capabilities");
    expect(await cachedRes.json<{ capabilities: T3ModelCapability[] }>()).toEqual({ capabilities });
    expect(capCalls()).toBe(1);

    const mapRes = await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        t3ProjectId: "t3-proj-bitig",
        t3ProjectTitle: "Bitig Workspace",
      }),
    });
    expect(mapRes.status).toBe(200);

    const listMapRes = await request("/api/t3/mappings");
    const { mappings } = await listMapRes.json<{ mappings: T3ProjectMapping[] }>();
    expect(mappings).toHaveLength(1);
    expect(mappings[0]?.t3ProjectId).toBe("t3-proj-bitig");

    // Verify no forbidden project mutation tool was called
    const calledNames = mockState.toolCalls.map((c) => c.name);
    expect(calledNames).not.toContain("t3_project_create");
    expect(calledNames).not.toContain("t3_project_update");
    expect(calledNames).not.toContain("t3_project_delete");
    expect(calledNames).not.toContain("t3_project_clone");
  });

  it("enforces pendingApproval, dependency, and project mapping gates before launching a T3 thread", async () => {
    await connectT3Host();

    const projRes = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    });
    const project = await projRes.json<Project>();

    const depRes = await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, title: "Prerequisite task" }),
    });
    const depTask = await depRes.json<Task>();

    const unapprovedRes = await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Needs approval first",
        pendingApproval: true,
      }),
    });
    const unapprovedTask = await unapprovedRes.json<Task>();

    const blockedRes = await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Blocked task",
        dependsOn: [depTask.id],
      }),
    });
    const blockedTask = await blockedRes.json<Task>();

    // 1. Refused when pendingApproval is true
    const res1 = await request(`/api/tasks/${unapprovedTask.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res1.status).toBe(400);

    // 2. Refused when blocked by unfinished dependency
    const res2 = await request(`/api/tasks/${blockedTask.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res2.status).toBe(400);

    // 3. Refused when project is not mapped
    const res3 = await request(`/api/tasks/${depTask.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res3.status).toBe(400);

    // Map the project and launch depTask
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        t3ProjectId: "t3-proj-bitig",
        t3ProjectTitle: "Bitig Workspace",
      }),
    });

    const launchRes = await request(`/api/tasks/${depTask.id}/t3-run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Bitig-Actor": "emre",
      },
      body: JSON.stringify({
        workspaceStrategy: "worktree",
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
      }),
    });
    expect(launchRes.status).toBe(201);
    const launched = await launchRes.json<{ run: AgentRun; task: Task; code?: string }>();
    expect(launched.code).toBe("BIT-1");
    expect(launched.run.threadId).toBe("thread-abc-123");
    expect(launched.run.state).toBe("working");
    expect(launched.run.startedBy).toBe("emre");
    expect(launched.task.status).toBe("in_progress");
    expect(launched.task.startedBy).toBe("emre");

    const launchCall = mockState.toolCalls.find((c) => c.name === "t3_thread_launch");
    expect(launchCall?.arguments).toMatchObject({
      projectId: "t3-proj-bitig",
      title: "BIT-1 Prerequisite task",
      clientRequestId: "BIT-1",
      workspaceStrategy: { type: "worktree", baseRef: "HEAD" },
      modelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7" },
    });
  });

  describe("OAuth scope request (BIT-148)", () => {
    it("requests every scope the host advertises, preferring the protected resource's list", () => {
      expect(resolveT3OAuthScope({ scopes_supported: ["orchestration:read", "orchestration:operate"] }, {})).toBe(
        "orchestration:read orchestration:operate",
      );
      expect(resolveT3OAuthScope({ scopes_supported: ["a"] }, { scopes_supported: ["b"] })).toBe("a");
      expect(resolveT3OAuthScope({}, { scopes_supported: ["b", "b", "c"] })).toBe("b c");
    });

    it("falls back to mcp:tools and drops invalid scope tokens", () => {
      expect(resolveT3OAuthScope(null, null)).toBe("mcp:tools");
      expect(resolveT3OAuthScope({ scopes_supported: "orchestration:read" }, {})).toBe("mcp:tools");
      expect(resolveT3OAuthScope({ scopes_supported: [] }, { scopes_supported: [] })).toBe("mcp:tools");
      expect(
        resolveT3OAuthScope({ scopes_supported: ["ok", "has space", 'quo"te', "back\\slash", 7, "x".repeat(201)] }, {}),
      ).toBe("ok");
    });

    it("puts the advertised scopes in the authorization URL", async () => {
      mockState.resourceScopes = ["orchestration:read", "orchestration:operate"];
      const startRes = await request("/api/t3/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mcpUrl: T3_MCP_URL }),
      });
      expect(startRes.status).toBe(200);
      const { authorizationUrl } = await startRes.json<{ authorizationUrl: string }>();
      expect(new URL(authorizationUrl).searchParams.get("scope")).toBe("orchestration:read orchestration:operate");
    });
  });
});
