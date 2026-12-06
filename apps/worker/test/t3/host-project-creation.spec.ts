import type { Project, T3HostConnectionStatus, T3ProjectMapping, Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import type { MockT3ServerState } from "./helpers/mock-state";
import { HOST_A_MCP_URL, HOST_B_MCP_URL, createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";

describe("host-bound project creation (#BIT-151)", () => {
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

  it("creates a project from a folder on a selected host, keeps existing T3 mappings intact, detaches (refused while sessions run), reattaches to another host, and deletes without touching host files", async () => {
    hostAState.remoteProjects = [{ id: "t3-legacy-existing", title: "Legacy", workspaceRoot: "~/www/legacy" }];
    hostBState.remoteProjects = [];
    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Workstation", kind: "user" });
    await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Container Host", kind: "container" });
    const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
    const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
    if (!hostA || !hostB) {
      throw new Error("Expected both Host A and Host B to be connected");
    }

    // Seed an existing legacy mapping without workspaceRoot to verify backward compatibility
    const legacyProject = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Legacy Mapped", key: "LEG" }),
      })
    ).json<Project>();
    await new T3D1Store(env.DB).upsertProjectMapping({
      projectId: legacyProject.id,
      hostId: hostA.id,
      t3ProjectId: "t3-legacy-existing",
      t3ProjectTitle: "Legacy",
    });

    // 1. Create a host-bound project on Host A from ~/www/website-redesign/ via POST /api/projects
    const createRes = await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Website Redesign",
        key: "WEB",
        hostId: hostA.id,
        workspaceRoot: "~/www/website-redesign/",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json<Project & { mapping: T3ProjectMapping; created: boolean }>();
    expect(created.created).toBe(true);
    expect(created.mapping).toMatchObject({
      projectId: created.id,
      hostId: hostA.id,
      t3ProjectId: "t3-proj-2",
      t3ProjectTitle: "Website Redesign",
      workspaceRoot: "~/www/website-redesign",
    });
    expect(hostAState.toolCalls.find((c) => c.name === "t3_project_create")?.arguments).toEqual({
      title: "Website Redesign",
      workspaceRoot: "~/www/website-redesign",
    });
    expect(hostBState.toolCalls.filter((c) => c.name === "t3_project_create")).toHaveLength(0);

    // Existing legacy mapping remains untouched alongside the new host-bound mapping
    const { mappings: afterCreateMappings } = await (
      await multiRequest("/api/t3/mappings")
    ).json<{ mappings: T3ProjectMapping[] }>();
    expect(afterCreateMappings.find((m) => m.projectId === legacyProject.id)).toMatchObject({
      projectId: legacyProject.id,
      hostId: hostA.id,
      t3ProjectId: "t3-legacy-existing",
      t3ProjectTitle: "Legacy",
    });
    expect(afterCreateMappings.find((m) => m.projectId === legacyProject.id)?.workspaceRoot).toBeUndefined();
    expect(afterCreateMappings.find((m) => m.projectId === created.id)?.workspaceRoot).toBe(
      "~/www/website-redesign",
    );

    // 2. Start a running session on the project; detaching must be refused on both REST routes and MCP
    const task = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: created.id, title: "Active session" }),
      })
    ).json<Task>();
    hostAState.launchThreadId = "thread-active-web";
    expect(
      (
        await multiRequest(`/api/tasks/${task.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        })
      ).status,
    ).toBe(201);

    const detachBusyRest1 = await multiRequest(`/api/t3/projects/${created.id}/host-folder`, {
      method: "DELETE",
    });
    expect(detachBusyRest1.status).toBe(409);
    expect((await detachBusyRest1.json<{ error: string }>()).error).toBe("project_busy");

    const detachBusyRest2 = await multiRequest(`/api/projects/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceRoot: null }),
    });
    expect(detachBusyRest2.status).toBe(409);
    expect((await detachBusyRest2.json<{ error: string }>()).error).toBe("project_busy");

    const detachBusyMcp = await multiMcpCall("update_project", {
      id: created.id,
      workspaceRoot: null,
    });
    expect(detachBusyMcp.isError).toBe(true);
    expect(detachBusyMcp.text).toContain("[project_busy]");
    expect(hostAState.toolCalls.some((c) => c.name === "t3_project_delete")).toBe(false);

    // Deleting the project while a session is active is also refused
    expect((await multiRequest(`/api/projects/${created.id}`, { method: "DELETE" })).status).toBe(409);

    // 3. Finish the session, then detach from Host A: removes T3 registration and mapping, leaves files untouched
    await new T3D1Store(env.DB).updateAgentRunState(task.id, { state: "finished" });
    hostAState.toolCalls.length = 0;

    const detachRes = await multiRequest(`/api/projects/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceRoot: null }),
    });
    expect(detachRes.status).toBe(200);
    expect(await detachRes.json()).toMatchObject({
      id: created.id,
      mapping: null,
      unregistered: true,
    });
    expect(hostAState.toolCalls.map((c) => c.name)).toEqual(["t3_project_list", "t3_project_delete"]);
    expect(hostAState.toolCalls[1]?.arguments).toEqual({ projectId: "t3-proj-2" });
    expect(await new T3D1Store(env.DB).getProjectMapping(created.id)).toBeUndefined();

    // 4. Reattach the project to Host B by choosing an existing folder on Host B
    const reattachRes = await multiRequest(`/api/projects/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostId: hostB.id,
        workspaceRoot: "/var/www/website-redesign/",
      }),
    });
    expect(reattachRes.status).toBe(200);
    const reattached = await reattachRes.json<Project & { mapping: T3ProjectMapping; created: boolean }>();
    expect(reattached.created).toBe(true);
    expect(reattached.mapping).toMatchObject({
      projectId: created.id,
      hostId: hostB.id,
      t3ProjectId: "t3-proj-1",
      t3ProjectTitle: "Website Redesign",
      workspaceRoot: "/var/www/website-redesign",
    });
    expect(hostBState.toolCalls.find((c) => c.name === "t3_project_create")?.arguments).toEqual({
      title: "Website Redesign",
      workspaceRoot: "/var/www/website-redesign",
    });

    // Also test MCP create_project, detach, and reattach across hosts
    const mcpCreate = await multiMcpCall("create_project", {
      name: "MCP Service",
      key: "MCP",
      hostId: hostA.id,
      workspaceRoot: "~/www/mcp-service/",
    });
    expect(mcpCreate.isError).toBeFalsy();
    const mcpProj = JSON.parse(mcpCreate.text) as Project & {
      mapping: T3ProjectMapping;
      created: boolean;
    };
    expect(mcpProj.created).toBe(true);
    expect(mcpProj.mapping).toMatchObject({
      projectId: mcpProj.id,
      hostId: hostA.id,
      workspaceRoot: "~/www/mcp-service",
    });

    const mcpDetach = await multiMcpCall("update_project", {
      id: mcpProj.id,
      workspaceRoot: null,
    });
    expect(mcpDetach.isError).toBeFalsy();
    expect(JSON.parse(mcpDetach.text)).toMatchObject({
      id: mcpProj.id,
      mapping: null,
      unregistered: true,
    });

    const mcpReattach = await multiMcpCall("update_project", {
      id: mcpProj.id,
      hostId: hostB.id,
      workspaceRoot: "/var/www/mcp-service",
    });
    expect(mcpReattach.isError).toBeFalsy();
    expect(JSON.parse(mcpReattach.text)).toMatchObject({
      id: mcpProj.id,
      created: true,
      mapping: {
        projectId: mcpProj.id,
        hostId: hostB.id,
        workspaceRoot: "/var/www/mcp-service",
      },
    });

    // 5. Delete project via REST and MCP: never touches host files or calls destructive host tools
    hostAState.toolCalls.length = 0;
    hostBState.toolCalls.length = 0;
    const delRest = await multiRequest(`/api/projects/${created.id}`, { method: "DELETE" });
    expect(delRest.status).toBe(204);
    expect(hostAState.toolCalls).toHaveLength(0);
    expect(hostBState.toolCalls).toHaveLength(0);
    expect(await new T3D1Store(env.DB).getProjectMapping(created.id)).toBeUndefined();

    const delMcp = await multiMcpCall("delete_project", { id: mcpProj.id });
    expect(delMcp.isError).toBeFalsy();
    expect(hostAState.toolCalls).toHaveLength(0);
    expect(hostBState.toolCalls).toHaveLength(0);
    expect(await new T3D1Store(env.DB).getProjectMapping(mcpProj.id)).toBeUndefined();

    // Legacy mapping is still untouched after all operations
    expect(await new T3D1Store(env.DB).getProjectMapping(legacyProject.id)).toMatchObject({
      projectId: legacyProject.id,
      hostId: hostA.id,
      t3ProjectId: "t3-legacy-existing",
    });
  });
});
