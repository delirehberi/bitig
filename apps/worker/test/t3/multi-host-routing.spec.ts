import type {
  AgentRun,
  Project,
  ProjectT3Thread,
  T3HostConnectionStatus,
  T3ProjectMapping,
  T3RunsLiveResponse,
  T3TaskRunLiveResponse,
  Task,
} from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import type { MockT3ServerState } from "./helpers/mock-state";
import { HOST_A_MCP_URL, HOST_B_MCP_URL, createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";

describe("multi-host T3 persistence: mappings and routing", () => {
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

  it("keeps at most one active host mapping per project and preserves the originating host on historical runs and project threads after reattaching", async () => {
    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
    await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Host B", kind: "container" });
    const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
    const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
    if (!hostA || !hostB) {
      throw new Error("Expected both Host A and Host B to be connected");
    }

    const project = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();

    // Map project to Host A
    const mapARes = await multiRequest(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostId: hostA.id,
        t3ProjectId: "t3-proj-a",
        t3ProjectTitle: "Alpha",
      }),
    });
    expect(mapARes.status).toBe(200);
    expect(await mapARes.json<T3ProjectMapping>()).toMatchObject({
      projectId: project.id,
      hostId: hostA.id,
      t3ProjectId: "t3-proj-a",
    });

    // Launch Task 1 run and Project Thread 1 while mapped to Host A
    const task1 = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Task on Host A" }),
      })
    ).json<Task>();
    hostAState.launchThreadId = "thread-on-host-a";
    const run1Res = await multiRequest(`/api/tasks/${task1.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(run1Res.status).toBe(201);
    expect((await run1Res.json<{ run: AgentRun }>()).run).toMatchObject({
      taskId: task1.id,
      hostId: hostA.id,
      threadId: "thread-on-host-a",
    });

    hostAState.launchThreadId = "proj-thread-on-host-a";
    const pt1Res = await multiRequest(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Inspect Host A", workspaceStrategy: "worktree" }),
    });
    expect(pt1Res.status).toBe(201);
    const pt1 = await pt1Res.json<ProjectT3Thread>();
    expect(pt1).toMatchObject({
      projectId: project.id,
      hostId: hostA.id,
      threadId: "proj-thread-on-host-a",
    });

    // Active sessions must prevent host removal and project reattachment (#BIT-149).
    expect((await multiRequest(`/api/t3/hosts/${hostA.id}`, { method: "DELETE" })).status).toBe(409);
    expect(
      (
        await multiRequest(`/api/t3/mappings/${project.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hostId: hostB.id, t3ProjectId: "t3-proj-b", t3ProjectTitle: "Beta" }),
        })
      ).status,
    ).toBe(409);
    const runStore = new T3D1Store(env.DB);
    await runStore.updateAgentRunState(task1.id, { state: "finished" });
    await runStore.updateProjectThreadState(project.id, pt1.threadId, { state: "finished", hostId: hostA.id });

    // Reattach after sessions finish: historical operations retain Host A.
    const mapBRes = await multiRequest(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostId: hostB.id,
        t3ProjectId: "t3-proj-b",
        t3ProjectTitle: "Beta",
      }),
    });
    expect(mapBRes.status).toBe(200);
    const { mappings } = await (await multiRequest("/api/t3/mappings")).json<{ mappings: T3ProjectMapping[] }>();
    expect(mappings).toHaveLength(1);
    expect(mappings[0]).toMatchObject({
      projectId: project.id,
      hostId: hostB.id,
      t3ProjectId: "t3-proj-b",
    });

    // Clear tool call logs to verify subsequent operations on historical runs/threads still target Host A
    hostAState.toolCalls.length = 0;
    hostBState.toolCalls.length = 0;

    // 1. Live status & reply on Task 1 route to Host A (never Host B)
    hostAState.threadStatus = "idle";
    hostAState.recentRunStatus = "completed";
    const live1Res = await multiRequest(`/api/tasks/${task1.id}/t3-run`);
    expect(live1Res.status).toBe(200);
    expect((await live1Res.json<T3TaskRunLiveResponse>()).run?.hostId).toBe(hostA.id);
    expect(hostAState.toolCalls.some((c) => c.name === "t3_thread_read")).toBe(true);
    expect(hostBState.toolCalls).toHaveLength(0);

    const reply1Res = await multiRequest(`/api/tasks/${task1.id}/t3-run/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Follow up on Host A", author: "emre" }),
    });
    expect(reply1Res.status).toBe(201);
    expect(hostAState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(true);
    expect(hostBState.toolCalls).toHaveLength(0);

    // 2. Reading & messaging Project Thread 1 route to Host A (never Host B)
    hostAState.toolCalls.length = 0;
    const msg1Res = await multiRequest(`/api/t3/projects/${project.id}/threads/${pt1.threadId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Message on Host A thread" }),
    });
    expect(msg1Res.status).toBe(201);
    expect(hostAState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(true);
    expect(hostBState.toolCalls).toHaveLength(0);

    // 3. New task run on the reattached project launches on Host B!
    const task2 = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Task on Host B" }),
      })
    ).json<Task>();
    hostBState.launchThreadId = "thread-on-host-b";
    const run2Res = await multiRequest(`/api/tasks/${task2.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(run2Res.status).toBe(201);
    expect((await run2Res.json<{ run: AgentRun }>()).run).toMatchObject({
      taskId: task2.id,
      hostId: hostB.id,
      t3ProjectId: "t3-proj-b",
      threadId: "thread-on-host-b",
    });
    expect(hostBState.toolCalls.some((c) => c.name === "t3_thread_launch")).toBe(true);

    // Stop Task 1 and settle Project Thread 1 on Host A, then verify Host A can be deleted
    expect((await multiRequest(`/api/tasks/${task1.id}/t3-run/stop`, { method: "POST" })).status).toBe(200);
    expect(
      (
        await multiRequest(`/api/t3/projects/${project.id}/threads/${pt1.threadId}/settle`, {
          method: "POST",
        })
      ).status,
    ).toBe(204);
    expect((await multiRequest(`/api/t3/hosts/${hostA.id}`, { method: "DELETE" })).status).toBe(204);
  });

  it("isolates identical threadId and t3ProjectId across different hosts and enforces tenant separation across organisations", async () => {
    // Both hosts advertise the exact same t3ProjectId and launch the exact same threadId
    hostAState.remoteProjects = [{ id: "t3-proj-shared", title: "SharedA", workspaceRoot: "~/www/SharedA" }];
    hostBState.remoteProjects = [{ id: "t3-proj-shared", title: "SharedB", workspaceRoot: "/var/www/SharedB" }];
    hostAState.launchThreadId = "thread-collision-1";
    hostBState.launchThreadId = "thread-collision-1";

    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
    await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Host B", kind: "container" });
    const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
    const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
    if (!hostA || !hostB) {
      throw new Error("Expected both Host A and Host B to be connected");
    }

    const proj1 = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Proj 1", key: "PR1" }),
      })
    ).json<Project>();
    const proj2 = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Proj 2", key: "PR2" }),
      })
    ).json<Project>();

    await multiRequest(`/api/t3/mappings/${proj1.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: hostA.id, t3ProjectId: "t3-proj-shared", t3ProjectTitle: "SharedA" }),
    });
    await multiRequest(`/api/t3/mappings/${proj2.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: hostB.id, t3ProjectId: "t3-proj-shared", t3ProjectTitle: "SharedB" }),
    });

    // Launch root-checkout project threads on both projects; neither collides on root busy check or DB index
    const pt1Res = await multiRequest(`/api/t3/projects/${proj1.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Root on Host A", workspaceStrategy: "root" }),
    });
    expect(pt1Res.status).toBe(201);

    const pt2Res = await multiRequest(`/api/t3/projects/${proj2.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Root on Host B", workspaceStrategy: "root" }),
    });
    expect(pt2Res.status).toBe(201);

    // Reconcile via GET /api/t3/runs when Host A's thread is running and Host B's thread is finished
    hostAState.threadList = [{ id: "thread-collision-1", status: "running", pendingRequestCount: 0 }];
    hostBState.threadList = [{ id: "thread-collision-1", status: "idle", pendingRequestCount: 0 }];
    const runsRes = await multiRequest("/api/t3/runs");
    expect(runsRes.status).toBe(200);
    const runsBody = await runsRes.json<T3RunsLiveResponse>();
    expect(runsBody.activeSessions?.find((s) => s.projectId === proj1.id)).toMatchObject({
      projectId: proj1.id,
      hostId: hostA.id,
      threadId: "thread-collision-1",
      state: "working",
    });
    expect(runsBody.activeSessions?.find((s) => s.projectId === proj2.id)).toBeUndefined();

    // Tenant separation: another organisation cannot see or mutate Host A or Host B
    const otherOrgStore = new T3D1Store(env.DB, "01a10000-0000-7000-8000-000000000099");
    expect(await otherOrgStore.listConnections()).toEqual([]);
    expect(await otherOrgStore.getConnection(hostA.id)).toBeUndefined();
    expect(await otherOrgStore.updateConnection(hostA.id, { label: "Hijacked" })).toBeUndefined();
    expect(await otherOrgStore.deleteConnection(hostA.id)).toBe(false);
    expect(
      (await otherOrgStore.getConnection(hostA.id)) ?? (await new T3D1Store(env.DB).getConnection(hostA.id)),
    ).toBeDefined();
  });
});
