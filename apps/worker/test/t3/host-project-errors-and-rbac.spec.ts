import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { Project, T3HostConnectionStatus, T3ProjectMapping } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import type { MockT3ServerState } from "./helpers/mock-state";
import {
  HOST_A_MCP_URL,
  HOST_B_MCP_URL,
  createMultiHostContext,
  createMultiHostRequests,
  createOrgMemberToken,
  createOutsiderOwnerToken,
} from "./helpers/multi-host";

describe("host-bound project creation: errors and RBAC (#BIT-151)", () => {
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

  it("covers invalid paths, missing folder with rollback, already-registered folder, retries, and offline host on REST and MCP", async () => {
    hostAState.remoteProjects = [];
    hostBState.remoteProjects = [];
    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
    const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostA = hosts[0];
    if (!hostA) {
      throw new Error("Expected Host A to be connected");
    }

    // 1. Invalid paths are rejected before calling T3 and create no project
    for (const badPath of ["../escape", "relative/path", "--upload-pack=x", "/", "~", "~/.."]) {
      const res = await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Invalid Path",
          key: "INV",
          hostId: hostA.id,
          workspaceRoot: badPath,
        }),
      });
      expect(res.status).toBe(400);
      const mcpRes = await multiMcpCall("create_project", {
        name: "Invalid Path",
        key: "INV",
        hostId: hostA.id,
        workspaceRoot: badPath,
      });
      expect(mcpRes.isError).toBe(true);
    }
    expect(hostAState.toolCalls).toHaveLength(0);
    expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

    // 2. Missing folder returns actionable error and rolls back the Bitig project so key can be reused
    hostAState.toolErrors = {
      t3_project_create: JSON.stringify({
        _tag: "OrchestratorMcpFailure",
        code: "invalid_request",
        message: "Workspace root ~/www/missing does not exist.",
      }),
    };
    const missingRest = await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Retryable",
        key: "RTY",
        hostId: hostA.id,
        workspaceRoot: "~/www/missing",
      }),
    });
    expect(missingRest.status).toBe(422);
    const missingBody = await missingRest.json<{ error: string; message: string }>();
    expect(missingBody.error).toBe("t3_rejected");
    expect(missingBody.message).toContain("does not exist");
    expect(missingBody.message).toContain("Check that the folder exists on the host");
    expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

    const missingMcp = await multiMcpCall("create_project", {
      name: "Retryable",
      key: "RTY",
      hostId: hostA.id,
      workspaceRoot: "~/www/missing",
    });
    expect(missingMcp.isError).toBe(true);
    expect(missingMcp.text).toContain("[t3_rejected]");
    expect(missingMcp.text).toContain("does not exist");
    expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

    // 3. Offline host returns actionable 503 host_offline error and rolls back the Bitig project
    hostAState.toolErrors = {};
    hostAState.failMcpConnection = true;
    const offlineRest = await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Retryable",
        key: "RTY",
        hostId: hostA.id,
        workspaceRoot: "~/www/retryable",
      }),
    });
    expect(offlineRest.status).toBe(503);
    const offlineBody = await offlineRest.json<{ error: string; message: string }>();
    expect(offlineBody.error).toBe("host_offline");
    expect(offlineBody.message).toContain("Check that T3 is running");
    expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

    const offlineMcp = await multiMcpCall("create_project", {
      name: "Retryable",
      key: "RTY",
      hostId: hostA.id,
      workspaceRoot: "~/www/retryable",
    });
    expect(offlineMcp.isError).toBe(true);
    expect(offlineMcp.text).toContain("[host_offline]");
    expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

    // 4. Retry when host comes back online and folder was already registered in T3 links it without duplicate registration
    hostAState.failMcpConnection = false;
    hostAState.remoteProjects = [{ id: "t3-preexisting", title: "retryable", workspaceRoot: "~/www/retryable" }];
    hostAState.toolCalls.length = 0;

    const retryRest = await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Retryable",
        key: "RTY",
        hostId: hostA.id,
        workspaceRoot: "~/www/retryable",
      }),
    });
    expect(retryRest.status).toBe(201);
    const recovered = await retryRest.json<Project & { mapping: T3ProjectMapping; created: boolean }>();
    expect(recovered.created).toBe(false);
    expect(recovered.mapping).toMatchObject({
      projectId: recovered.id,
      hostId: hostA.id,
      t3ProjectId: "t3-preexisting",
      workspaceRoot: "~/www/retryable",
    });
    expect(hostAState.toolCalls.some((c) => c.name === "t3_project_create")).toBe(false);

    // 5. Creating another project pointing to a folder already linked to Retryable fails with 409 folder_mapped_to_other_project and rolls back
    const conflictRest = await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Duplicate Folder",
        key: "DUP",
        hostId: hostA.id,
        workspaceRoot: "~/www/retryable",
      }),
    });
    expect(conflictRest.status).toBe(409);
    expect((await conflictRest.json<{ error: string }>()).error).toBe("folder_mapped_to_other_project");
    const allProjects = await (await multiRequest("/api/projects")).json<Project[]>();
    expect(allProjects.map((p) => p.key)).toEqual(["RTY"]);
  });

  it("refuses members (viewer, editor, platform admin) and non-members on REST and MCP", async () => {
    hostAState.remoteProjects = [];
    hostBState.remoteProjects = [];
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
        body: JSON.stringify({
          name: "Owner Bound",
          key: "OWN",
          hostId: hostA.id,
          workspaceRoot: "~/www/owner-bound",
        }),
      })
    ).json<Project & { mapping: T3ProjectMapping }>();

    const viewerAuth = await createOrgMemberToken("viewer", false);
    const editorAuth = await createOrgMemberToken("editor", false);
    const adminEditorAuth = await createOrgMemberToken("editor", true);
    const outsiderAuth = await createOutsiderOwnerToken();

    hostAState.toolCalls.length = 0;
    hostBState.toolCalls.length = 0;

    for (const Authorization of [viewerAuth, editorAuth, adminEditorAuth]) {
      // Create project from folder (REST + MCP)
      expect(
        (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { Authorization, "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Forbidden",
              key: "FRB",
              hostId: hostA.id,
              workspaceRoot: "~/www/forbidden",
            }),
          })
        ).status,
      ).toBe(403);
      const mcpCreate = await multiMcpCall(
        "create_project",
        { name: "Forbidden", key: "FRB", hostId: hostA.id, workspaceRoot: "~/www/forbidden" },
        { Authorization },
      );
      expect(mcpCreate.isError).toBe(true);
      expect(mcpCreate.text).toContain("owner role required");

      // Detach (REST + MCP)
      expect(
        (
          await multiRequest(`/api/projects/${project.id}`, {
            method: "PATCH",
            headers: { Authorization, "Content-Type": "application/json" },
            body: JSON.stringify({ workspaceRoot: null }),
          })
        ).status,
      ).toBe(403);
      const mcpDetach = await multiMcpCall(
        "update_project",
        { id: project.id, workspaceRoot: null },
        { Authorization },
      );
      expect(mcpDetach.isError).toBe(true);
      expect(mcpDetach.text).toContain("owner role required");

      // Reattach (REST + MCP)
      expect(
        (
          await multiRequest(`/api/projects/${project.id}`, {
            method: "PATCH",
            headers: { Authorization, "Content-Type": "application/json" },
            body: JSON.stringify({ hostId: hostB.id, workspaceRoot: "/var/www/owner-bound" }),
          })
        ).status,
      ).toBe(403);
      const mcpReattach = await multiMcpCall(
        "update_project",
        { id: project.id, hostId: hostB.id, workspaceRoot: "/var/www/owner-bound" },
        { Authorization },
      );
      expect(mcpReattach.isError).toBe(true);
      expect(mcpReattach.text).toContain("owner role required");

      // Delete project (REST + MCP)
      expect(
        (await multiRequest(`/api/projects/${project.id}`, { method: "DELETE", headers: { Authorization } })).status,
      ).toBe(403);
      const mcpDelete = await multiMcpCall("delete_project", { id: project.id }, { Authorization });
      expect(mcpDelete.isError).toBe(true);
      expect(mcpDelete.text).toContain("owner role required");
    }

    // Non-member (owner of another org) is refused with 404 when targeting this org or project
    for (const reqInit of [
      {
        path: "/api/projects",
        method: "POST",
        body: { name: "CrossOrg", key: "CRO", hostId: hostA.id, workspaceRoot: "~/www/cross" },
      },
      {
        path: `/api/projects/${project.id}`,
        method: "PATCH",
        body: { workspaceRoot: null },
      },
      {
        path: `/api/projects/${project.id}`,
        method: "PATCH",
        body: { hostId: hostB.id, workspaceRoot: "/var/www/cross" },
      },
      {
        path: `/api/projects/${project.id}`,
        method: "DELETE",
      },
    ]) {
      const res = await multiRequest(reqInit.path, {
        method: reqInit.method,
        headers: {
          Authorization: outsiderAuth,
          "X-Bitig-Org": DEFAULT_ORGANISATION_ID,
          "Content-Type": "application/json",
        },
        ...(reqInit.body ? { body: JSON.stringify(reqInit.body) } : {}),
      });
      expect(res.status).toBe(404);
    }

    expect(hostAState.toolCalls).toHaveLength(0);
    expect(hostBState.toolCalls).toHaveLength(0);
    expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toMatchObject({
      projectId: project.id,
      hostId: hostA.id,
      workspaceRoot: "~/www/owner-bound",
    });
  });
});
