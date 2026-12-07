import { DEFAULT_ORGANISATION_ID, defaultIdGenerator } from "@bitig/core";
import type { Task } from "@bitig/core";
import { D1AccessTokenStore, D1OrganisationStore, D1UserStore, T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/auth-crypto";
import { BASE_URL, T3_MCP_URL } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import { FOLDER, createHostFolderHelpers } from "./helpers/host-folder";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("host folder registration (BIT-148), permissions and unregistering", () => {
  let mockState: MockT3ServerState;
  let app: T3TestContext["app"];
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, app, request, connectT3Host } = await createT3TestContext());
  });

  const { createProject, registerFolder, unregisterFolder, checkFolder, projectToolCalls, memberAuthHeader } =
    createHostFolderHelpers(
      (path, init) => request(path, init),
      () => mockState,
    );

  beforeEach(() => {
    mockState.remoteProjects = [];
  });

  it.each([
    { role: "viewer", platformAdmin: false },
    { role: "editor", platformAdmin: false },
    { role: "editor", platformAdmin: true },
  ] as const)(
    "denies host and project administration for $role (platform admin: $platformAdmin) across REST and MCP",
    async ({ role, platformAdmin }) => {
      await connectT3Host();
      const project = await createProject("Permission boundary", "PER");
      const bundle = await (await request(`/api/projects/${project.id}/export`)).json<unknown>();
      const Authorization = await memberAuthHeader(role, platformAdmin);
      const callsBefore = mockState.toolCalls.length;
      const writes = [
        { path: "/api/t3/oauth/start", method: "POST", body: { mcpUrl: T3_MCP_URL } },
        { path: "/api/t3/oauth/start", method: "POST", body: { mcpUrl: T3_MCP_URL, hostId: "default" } },
        { path: "/api/t3/hosts/default", method: "PATCH", body: { label: "Hijack" } },
        { path: "/api/t3/hosts/default", method: "DELETE" },
        { path: "/api/t3/connection", method: "DELETE" },
        {
          path: `/api/t3/mappings/${project.id}`,
          method: "PUT",
          body: { t3ProjectId: "t3-proj-1", t3ProjectTitle: "Hijack" },
        },
        { path: `/api/t3/mappings/${project.id}`, method: "DELETE" },
        { path: "/api/projects", method: "POST", body: { name: "Forbidden" } },
        { path: `/api/projects/${project.id}`, method: "DELETE" },
        { path: "/api/projects/import", method: "POST", body: bundle },
      ];
      for (const write of writes) {
        const response = await request(write.path, {
          method: write.method,
          headers: { Authorization, "Content-Type": "application/json" },
          ...(write.body !== undefined ? { body: JSON.stringify(write.body) } : {}),
        });
        expect(response.status, `${role} ${write.method} ${write.path}`).toBe(403);
      }
      for (const [name, args] of [
        ["create_project", { name: "Forbidden" }],
        ["delete_project", { id: project.id }],
      ] as const) {
        const response = await request("/mcp", {
          method: "POST",
          headers: { Authorization, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        });
        expect(await response.text()).toContain("owner role required");
      }
      expect(mockState.toolCalls).toHaveLength(callsBefore);
      const status = await request("/api/t3/hosts/default", { headers: { Authorization } });
      expect(status.status).toBe(200);
      const statusText = await status.text();
      expect(statusText).not.toContain("encryptedAccessToken");
      expect(statusText).not.toContain("tokenIv");
      expect(statusText).not.toContain("t3-secret-bearer-token-value");
      expect((await request(`/api/projects/${project.id}`, { headers: { Authorization } })).status).toBe(200);
    },
  );

  it("allows members to execute mapped projects and blocks viewers from MCP launch", async () => {
    await connectT3Host();
    const project = await createProject("Member execution", "MEM");
    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
    const Authorization = await memberAuthHeader("editor");
    const taskResponse = await request("/api/tasks", {
      method: "POST",
      headers: { Authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, title: "Member task" }),
    });
    expect(taskResponse.status).toBe(201);
    const task = await taskResponse.json<Task>();
    expect(
      (
        await request(`/api/tasks/${task.id}/t3-run`, {
          method: "POST",
          headers: { Authorization, "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        })
      ).status,
    ).toBe(201);
    expect((await request(`/api/t3/capabilities?taskId=${task.id}`, { headers: { Authorization } })).status).toBe(200);
    const viewer = await memberAuthHeader("viewer");
    const callsBefore = mockState.toolCalls.length;
    const response = await request("/mcp", {
      method: "POST",
      headers: {
        Authorization: viewer,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "start_t3_thread", arguments: { taskId: task.id } },
      }),
    });
    expect(await response.text()).toContain("editor role required");
    expect(mockState.toolCalls).toHaveLength(callsBefore);
    expect((await request(`/api/t3/connection?hostId=default`, { method: "DELETE" })).status).toBe(409);
    expect((await request(`/api/t3/mappings/${project.id}`, { method: "DELETE" })).status).toBe(409);
    expect((await request(`/api/projects/${project.id}`, { method: "DELETE" })).status).toBe(409);

    // Nonmember / owner of another organisation cannot inspect or mutate this organisation's hosts, projects, or runs.
    const outsider = await new D1UserStore(env.DB).create({
      email: `outsider-${defaultIdGenerator()}@bitig.test`,
      username: `outsider${String(Date.now())}`,
      displayName: "Outsider Owner",
    });
    const otherOrg = await new D1OrganisationStore(env.DB).create(
      {
        name: "Other Org",
        slug: `other-${String(Date.now())}`,
      },
      outsider.id,
    );
    const rawOutsiderToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
    await new D1AccessTokenStore(env.DB).create({
      userId: outsider.id,
      orgId: otherOrg.id,
      name: "outsider owner token",
      tokenHash: await sha256Hex(rawOutsiderToken),
      prefix: rawOutsiderToken.slice(0, 8),
    });
    const outsiderAuth = `Bearer ${rawOutsiderToken}`;
    expect((await request("/api/t3/hosts/default", { headers: { Authorization: outsiderAuth } })).status).toBe(404);
    expect(
      (
        await request("/api/t3/hosts/default", {
          method: "PATCH",
          headers: { Authorization: outsiderAuth, "Content-Type": "application/json" },
          body: JSON.stringify({ label: "Cross-org hijack" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(`/api/t3/mappings/${project.id}`, {
          method: "PUT",
          headers: { Authorization: outsiderAuth, "Content-Type": "application/json" },
          body: JSON.stringify({ hostId: "default", t3ProjectId: "t3-proj-1", t3ProjectTitle: "Hijack" }),
        })
      ).status,
    ).toBe(404);
    expect((await request(`/api/tasks/${task.id}/t3-run`, { headers: { Authorization: outsiderAuth } })).status).toBe(
      404,
    );
    expect(
      (
        await request("/api/t3/hosts", {
          headers: { Authorization: outsiderAuth, "X-Bitig-Org": DEFAULT_ORGANISATION_ID },
        })
      ).status,
    ).toBe(404);
  });

  it("refuses unauthenticated callers", async () => {
    const res = await app.request(
      `${BASE_URL}/api/t3/host-folders/check`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceRoot: FOLDER }),
      },
      env,
    );
    expect(res.status).toBe(401);
    expect(projectToolCalls()).toHaveLength(0);
  });

  it("unregisters only through t3_project_delete and removes the link", async () => {
    await connectT3Host();
    const project = await createProject("Detach", "DTC");
    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
    mockState.toolCalls = [];

    const res = await unregisterFolder(project.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ unregistered: true });
    // Bitig never touches host files: the only change it asks of T3 is deleting the project
    // record, which T3 documents as leaving the folder on disk.
    expect(mockState.toolCalls.map((call) => call.name)).toEqual(["t3_project_list", "t3_project_delete"]);
    expect(mockState.toolCalls[1]?.arguments).toEqual({ projectId: "t3-proj-1" });
    expect(mockState.remoteProjects).toHaveLength(0);
    expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeUndefined();

    const again = await unregisterFolder(project.id);
    expect(await again.json()).toEqual({ unregistered: false });
  });

  it("passes force only when asked and validates the flag", async () => {
    await connectT3Host();
    const project = await createProject("Force", "FRC");
    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);

    expect((await unregisterFolder(project.id, "?force=yes")).status).toBe(400);
    expect((await unregisterFolder(project.id, "?force=true")).status).toBe(200);
    const remove = mockState.toolCalls.find((call) => call.name === "t3_project_delete");
    expect(remove?.arguments).toEqual({ projectId: "t3-proj-1", force: true });
  });

  it("only removes the link when the T3 project is already gone", async () => {
    await connectT3Host();
    const project = await createProject("Gone", "GNE");
    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
    mockState.remoteProjects = [];

    expect((await unregisterFolder(project.id)).status).toBe(200);
    expect(projectToolCalls().some((call) => call.name === "t3_project_delete")).toBe(false);
    expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeUndefined();
  });

  it("refuses to unregister while a session is active", async () => {
    await connectT3Host();
    const project = await createProject("Busy", "BSY");
    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Running" }),
      })
    ).json<Task>();
    const store = new T3D1Store(env.DB);
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: task.id,
      t3ProjectId: "t3-proj-1",
      threadId: "thread-busy",
      state: "working",
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });

    const res = await unregisterFolder(project.id);
    expect(res.status).toBe(409);
    expect((await res.json<{ error: string }>()).error).toBe("project_busy");
    expect(projectToolCalls().some((call) => call.name === "t3_project_delete")).toBe(false);
    expect(await store.getProjectMapping(project.id)).toBeDefined();
  });

  it("refuses to unregister a T3 project another Bitig project also uses", async () => {
    await connectT3Host();
    const first = await createProject("Shared A", "SHA");
    const second = await createProject("Shared B", "SHB");
    expect((await registerFolder(first.id, { workspaceRoot: FOLDER })).status).toBe(201);
    // A link made before #BIT-148 through the plain mapping route.
    await new T3D1Store(env.DB).upsertProjectMapping({
      projectId: second.id,
      t3ProjectId: "t3-proj-1",
      t3ProjectTitle: "Acme",
    });

    const res = await unregisterFolder(first.id);
    expect(res.status).toBe(409);
    expect((await res.json<{ error: string }>()).error).toBe("t3_project_shared");
    expect(projectToolCalls().some((call) => call.name === "t3_project_delete")).toBe(false);
  });

  it("checks whether a folder is registered and which project uses it", async () => {
    await connectT3Host();
    const project = await createProject("Checked", "CHK");
    expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);

    const registered = await checkFolder({ workspaceRoot: FOLDER });
    expect(registered.status).toBe(200);
    expect(await registered.json()).toEqual({
      workspaceRoot: FOLDER,
      t3Project: { id: "t3-proj-1", title: "Checked" },
      mappedProjectId: project.id,
    });

    const unregistered = await checkFolder({ workspaceRoot: "~/www/new" });
    expect(await unregistered.json()).toEqual({ workspaceRoot: "~/www/new" });
  });
});
