import { DEFAULT_ORGANISATION_ID, defaultIdGenerator } from "@bitig/core";
import type {
  Project,
  ProjectT3ThreadMessagesResponse,
  T3ConnectionStatus,
  T3HostConnectionStatus,
  T3RemoteProject,
} from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import { BASE_URL } from "./helpers/constants";
import type { MockT3ServerState } from "./helpers/mock-state";
import { HOST_A_MCP_URL, HOST_B_MCP_URL, createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";

describe("multi-host T3 persistence: connections", () => {
  let hostAState: MockT3ServerState;
  let hostBState: MockT3ServerState;
  let multiApp: ReturnType<typeof createApp>;
  let testClientIp: string;

  const { multiRequest, authorizeHost } = createMultiHostRequests(
    () => multiApp,
    () => testClientIp,
  );

  beforeEach(async () => {
    ({ hostAState, hostBState, multiApp, testClientIp } = await createMultiHostContext());
  });

  it("tells an initial host connection apart from a reauthorisation, and reports the host kind", async () => {
    const initialLocation = await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Workstation", kind: "user" });
    expect(initialLocation).toBe(`${BASE_URL}/settings?t3=connected&t3_action=new&t3_kind=user`);

    const hostsRes = await multiRequest("/api/t3/hosts");
    const { hosts } = await hostsRes.json<{ hosts: T3HostConnectionStatus[] }>();
    const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
    if (!hostA) {
      throw new Error("Expected Host A to be connected");
    }

    const reauthLocation = await authorizeHost({ mcpUrl: HOST_A_MCP_URL, hostId: hostA.id, kind: "user" });
    expect(reauthLocation).toBe(`${BASE_URL}/settings?t3=connected&t3_action=reauth&t3_kind=user`);

    const containerLocation = await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Sandbox", kind: "container" });
    expect(containerLocation).toBe(`${BASE_URL}/settings?t3=connected&t3_action=new&t3_kind=container`);
  });

  it("maintains two independently authenticated hosts, scopes OAuth reauthorisation and capability caches per host, and supports host CRUD", async () => {
    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Workstation", kind: "user" });
    await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Sandbox", kind: "container" });

    const hostsRes = await multiRequest("/api/t3/hosts");
    expect(hostsRes.status).toBe(200);
    const { hosts } = await hostsRes.json<{ hosts: T3HostConnectionStatus[] }>();
    expect(hosts).toHaveLength(2);
    const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
    const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
    if (!hostA || !hostB) {
      throw new Error("Expected both Host A and Host B to be connected");
    }
    expect(hostA).toMatchObject({
      id: "default",
      connected: true,
      label: "Workstation",
      kind: "user",
      projectsRoot: "~/www",
      mcpUrl: HOST_A_MCP_URL,
    });
    expect(hostB).toMatchObject({
      connected: true,
      label: "Sandbox",
      kind: "container",
      projectsRoot: "/var/www",
      mcpUrl: HOST_B_MCP_URL,
    });
    expect(hostB.id).not.toBe("default");

    // Per-host connection status and GET /api/t3/hosts/:hostId
    const statusARes = await multiRequest(`/api/t3/connection?hostId=${hostA.id}`);
    expect(await statusARes.json<T3ConnectionStatus>()).toMatchObject({
      connected: true,
      id: hostA.id,
      label: "Workstation",
      kind: "user",
      projectsRoot: "~/www",
      mcpUrl: HOST_A_MCP_URL,
    });
    const hostBDetailRes = await multiRequest(`/api/t3/hosts/${hostB.id}`);
    expect(await hostBDetailRes.json<T3HostConnectionStatus>()).toMatchObject({
      id: hostB.id,
      label: "Sandbox",
      kind: "container",
      projectsRoot: "/var/www",
    });

    // PATCH /api/t3/hosts/:hostId updates label/projectsRoot on Host B only
    const patchRes = await multiRequest(`/api/t3/hosts/${hostB.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Cloud Sandbox", projectsRoot: "/srv/workspaces/" }),
    });
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json<T3HostConnectionStatus>()).toMatchObject({
      id: hostB.id,
      label: "Cloud Sandbox",
      kind: "container",
      projectsRoot: "/srv/workspaces",
    });

    // Per-host project listing
    const projARes = await multiRequest(`/api/t3/projects?hostId=${hostA.id}`);
    expect((await projARes.json<{ projects: T3RemoteProject[] }>()).projects).toEqual([
      { id: "t3-proj-a", title: "Alpha", workspaceRoot: "~/www/Alpha" },
    ]);
    const projBRes = await multiRequest(`/api/t3/projects?hostId=${hostB.id}`);
    expect((await projBRes.json<{ projects: T3RemoteProject[] }>()).projects).toEqual([
      { id: "t3-proj-b", title: "Beta", workspaceRoot: "/var/www/Beta" },
    ]);

    // Per-host capability caching: Host A and Host B do not share cache entries
    expect((await multiRequest(`/api/t3/capabilities?hostId=${hostA.id}`)).status).toBe(200);
    expect((await multiRequest(`/api/t3/capabilities?hostId=${hostA.id}`)).status).toBe(200);
    expect(hostAState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(1);
    expect(hostBState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(0);

    expect((await multiRequest(`/api/t3/capabilities?hostId=${hostB.id}`)).status).toBe(200);
    expect((await multiRequest(`/api/t3/capabilities?hostId=${hostB.id}`)).status).toBe(200);
    expect(hostBState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(1);

    // Reauthorising Host A rotates Host A's token & invalidates Host A's capability cache without touching Host B
    hostAState.accessToken = "token-host-a-v2";
    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, hostId: hostA.id });

    // Host B still works with token-host-b-v1 and its capability cache remains warm
    expect((await multiRequest(`/api/t3/capabilities?hostId=${hostB.id}`)).status).toBe(200);
    expect(hostBState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(1);

    // Host A's updatedAt changed on reauthorisation, so its capability cache refreshes with token-host-a-v2
    expect((await multiRequest(`/api/t3/capabilities?hostId=${hostA.id}`)).status).toBe(200);
    expect(hostAState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(2);
  });

  it("isolates identical project thread IDs, explicit disconnection, and unavailable hosts", async () => {
    await authorizeHost({ mcpUrl: HOST_A_MCP_URL });
    await authorizeHost({ mcpUrl: HOST_B_MCP_URL });
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const hosts = await store.listConnections();
    const hostA = hosts.find((host) => host.mcpUrl === HOST_A_MCP_URL);
    const hostB = hosts.find((host) => host.mcpUrl === HOST_B_MCP_URL);
    if (!hostA || !hostB) throw new Error("Expected both hosts");
    const project = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Host collisions", key: "COL" }),
      })
    ).json<Project>();
    const now = Date.now();
    const threadId = "same-remote-id";
    for (const host of [hostA, hostB]) {
      await store.saveProjectThread({
        id: defaultIdGenerator(),
        projectId: project.id,
        hostId: host.id,
        t3ProjectId: "same-project-id",
        threadId,
        title: host.id,
        state: "finished",
        workspaceStrategy: "worktree",
        startedAt: now,
        updatedAt: now,
      });
    }
    const path = `/api/t3/projects/${project.id}/threads/${threadId}`;
    expect((await multiRequest(`${path}/messages`)).status).toBe(400);
    expect((await multiRequest(`${path}/settle`, { method: "POST" })).status).toBe(400);
    expect(hostAState.toolCalls).toHaveLength(0);
    expect(hostBState.toolCalls).toHaveLength(0);
    hostAState.threadStatus = "idle";
    hostAState.recentRunStatus = "completed";
    const read = await multiRequest(`${path}/messages?hostId=${hostA.id}`);
    expect(read.status).toBe(200);
    expect((await read.json<ProjectT3ThreadMessagesResponse>()).thread.hostId).toBe(hostA.id);
    expect(hostBState.toolCalls).toHaveLength(0);
    expect((await multiRequest(`${path}/settle?hostId=${hostA.id}`, { method: "POST" })).status).toBe(204);
    expect(await store.getProjectThread(project.id, threadId, hostA.id)).toBeUndefined();
    expect(await store.getProjectThread(project.id, threadId, hostB.id)).toBeDefined();

    expect((await multiRequest("/api/t3/connection", { method: "DELETE" })).status).toBe(400);
    expect(await store.listConnections()).toHaveLength(2);
    expect((await multiRequest(`/api/t3/connection?hostId=${hostA.id}`, { method: "DELETE" })).status).toBe(204);
    expect(await store.getConnection(hostB.id)).toBeDefined();
    hostBState.failMcpConnection = true;
    const offline = await multiRequest(`${path}/messages?hostId=${hostB.id}`);
    expect(offline.status).toBe(502);
    expect(await offline.text()).toContain(hostB.id);
    hostBState.failMcpConnection = false;
    await env.DB.prepare("UPDATE t3_connections SET expires_at = ? WHERE id = ?")
      .bind(now - 1, hostB.id)
      .run();
    const expired = await multiRequest(`${path}/messages?hostId=${hostB.id}`);
    expect(expired.status).toBe(400);
    expect(await expired.text()).toContain(hostB.id);
    expect((await multiRequest(`/api/t3/connection?hostId=${hostB.id}`, { method: "DELETE" })).status).toBe(204);
    const disconnected = await multiRequest(`${path}/messages?hostId=${hostB.id}`);
    expect(disconnected.status).toBe(400);
    expect(await disconnected.text()).toContain(hostB.id);
    expect(await store.getProjectThread(project.id, threadId, hostB.id)).toBeDefined();
  });
});
