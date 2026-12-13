import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, ROLE_TEMPLATE_SEEDS, defaultIdGenerator } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { applyD1Migrations } from "../test/helpers/d1-migrations";
import { TEST_AUTH_HEADER, TEST_MCP_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "../test/constants";
import { createApp } from "./index";
import { mintMcpRunToken } from "./mcp-run-token";

const app = createApp({});
const storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID });
const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
const marketing = ROLE_TEMPLATE_SEEDS.find((role) => role.slug === "marketing-assistant");
if (!marketing) throw new Error("Marketing role seed is missing");
const marketingRoleId = marketing.id;
const projectManager = ROLE_TEMPLATE_SEEDS.find((role) => role.slug === "project-manager");
if (!projectManager) throw new Error("Project Manager role seed is missing");
const projectManagerRoleId = projectManager.id;

async function fixture(roleId: string | null = marketingRoleId) {
  const project = await storage.createProject({ name: "MCP authorization" });
  const task = await storage.saveTask({ projectId: project.id, title: "Restricted run" });
  const run = await store.saveAgentRun({
    id: defaultIdGenerator(),
    taskId: task.id,
    t3ProjectId: "test-project",
    threadId: "test-thread",
    state: "working",
    roleId: roleId ?? undefined,
    startedAt: Date.now(),
    updatedAt: Date.now(),
  });
  const token = await mintMcpRunToken({ runId: run.id, orgId: DEFAULT_ORGANISATION_ID }, TEST_T3_ENCRYPTION_KEY);
  return { task, run, authorization: `Bearer ${token}` };
}

async function callTool(name: string, args: Record<string, unknown>, authorization = TEST_MCP_AUTH_HEADER) {
  const response = await app.request(
    "https://bitig.test/mcp",
    {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    },
    env,
  );
  return { status: response.status, text: await response.text() };
}

describe("MCP role tool authorization", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
  });

  it("allows the role's task tools without requiring a caller runId", async () => {
    const { task, authorization } = await fixture();
    const result = await callTool("get_task", { id: task.id }, authorization);
    expect(result.status).toBe(200);
    expect(result.text).not.toContain('"isError":true');
    expect(result.text).toContain(task.title);
  });

  it.each(["report_t3_git_metadata", "complete_task", "set_plan"])(
    "allows the progress tool %s for an active role outside its allowlist (#BIT-410)",
    async (tool) => {
      const { authorization } = await fixture();
      const result = await callTool(tool, {}, authorization);
      expect(result.text).not.toContain("tool_allowlist");
    },
  );

  it("lets an umbrella run as Project Manager start and merge a child with the default allowlist (#BIT-410)", async () => {
    const { task, authorization } = await fixture(projectManagerRoleId);
    for (const tool of ["start_ready_children", "start_t3_thread", "report_child_merge"]) {
      const result = await callTool(
        tool,
        { parentTaskId: task.id, taskId: task.id, childTaskId: task.id },
        authorization,
      );
      expect(result.text).not.toContain("tool_allowlist");
    }
  });

  it.each(["delete_task", "create_webhook", "list_org_roles", "start_ready_children"])(
    "denies %s and durably records the tool, role and run",
    async (tool) => {
      const { task, run, authorization } = await fixture();
      const result = await callTool(tool, { id: task.id, taskId: task.id }, authorization);
      expect(result.text).toContain('"isError":true');
      expect(result.text).toContain(tool);
      expect(result.text).toContain(marketing.content.name);
      expect(result.text).toContain(run.id);
      const comments = await storage.getComments(task.id);
      expect(
        comments.some(
          (comment) =>
            comment.body.includes(tool) &&
            comment.body.includes(marketing.content.name) &&
            comment.body.includes(run.id),
        ),
      ).toBe(true);
      expect(await storage.getTask(task.id)).toBeDefined();
    },
  );

  it("also checks explicit runId with a regular organisation credential", async () => {
    const { task, run } = await fixture();
    const result = await callTool("list_org_roles", { runId: run.id });
    expect(result.text).toContain('"isError":true');
    expect((await storage.getComments(task.id))[0]?.body).toContain(run.id);
  });

  it("rejects spoofed runId even on an otherwise allowed tool", async () => {
    const { task, authorization } = await fixture();
    const result = await callTool("get_task", { id: task.id, runId: defaultIdGenerator() }, authorization);
    expect(result.text).toContain("does not match");
    expect((await storage.getComments(task.id))[0]?.body).toContain("get_task");
  });

  it("accepts the authenticated runId and rejects malformed explicit identities", async () => {
    const { task, run, authorization } = await fixture();
    expect((await callTool("get_task", { id: task.id, runId: run.id }, authorization)).text).not.toContain(
      '"isError":true',
    );
    for (const runId of [null, 42, {}, defaultIdGenerator()]) {
      expect((await callTool("list_org_roles", { runId })).text).toContain('"isError":true');
    }
  });

  it("fails closed and audits a run whose role no longer resolves", async () => {
    const roleId = defaultIdGenerator();
    const { task, authorization } = await fixture(roleId);
    expect((await callTool("get_task", { id: task.id }, authorization)).text).toContain(roleId);
    expect((await storage.getComments(task.id))[0]?.body).toContain(roleId);
  });

  it("does not execute a denied tool when its audit write fails", async () => {
    const { task, authorization } = await fixture();
    await env.DB.exec(
      "CREATE TRIGGER reject_mcp_audit BEFORE INSERT ON comments BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END",
    );
    try {
      expect((await callTool("delete_task", { id: task.id }, authorization)).text).toContain('"isError":true');
      expect(await storage.getTask(task.id)).not.toBeNull();
    } finally {
      await env.DB.exec("DROP TRIGGER reject_mcp_audit");
    }
  });

  it("keeps unbound runs and regular credentials compatible", async () => {
    const { run, authorization } = await fixture(null);
    for (const header of [authorization, TEST_MCP_AUTH_HEADER]) {
      const result = await callTool("list_org_roles", {}, header);
      expect(result.status).toBe(200);
      expect(result.text).toContain("marketing-assistant");
    }
    await env.DB.prepare("UPDATE agent_runs SET state = 'finished' WHERE id = ?").bind(run.id).run();
    expect((await callTool("list_org_roles", { runId: run.id })).text).not.toContain('"isError":true');
    expect((await callTool("list_org_roles", {}, authorization)).status).toBe(401);
  });

  it("does not accept run credentials on REST routes outside the MCP guard", async () => {
    const { authorization } = await fixture();
    const response = await app.request(
      "https://bitig.test/api/projects",
      {
        headers: { Authorization: authorization },
      },
      env,
    );
    expect(response.status).toBe(401);
  });

  it("cannot dispatch a denied tool by wrapping it in a JSON-RPC batch", async () => {
    const { task, authorization } = await fixture();
    const response = await app.request(
      "https://bitig.test/mcp",
      {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify([
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "add_comment", arguments: { taskId: task.id, body: "Batch must not run" } },
          },
          { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "delete_task", arguments: { id: task.id } } },
        ]),
      },
      env,
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("tool is not in the effective role tool_allowlist");
    expect(await storage.getTask(task.id)).not.toBeNull();
    const comments = await storage.getComments(task.id);
    expect(comments).toHaveLength(1);
    expect(comments[0]?.body).toContain("delete_task");
  });

  it("allows authorized JSON-RPC batches", async () => {
    const { task, authorization } = await fixture();
    const response = await app.request(
      "https://bitig.test/mcp",
      {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify([
          { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_task", arguments: { id: task.id } } },
        ]),
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(task.title);
  });

  it.each(["finished", "failed", "stopped", "offline"])("revokes credentials for %s runs", async (state) => {
    const { run, authorization } = await fixture();
    await env.DB.prepare("UPDATE agent_runs SET state = ? WHERE id = ?").bind(state, run.id).run();
    expect((await callTool("get_task", {}, authorization)).status).toBe(401);
    expect((await callTool("list_org_roles", { runId: run.id })).text).toContain('"isError":true');
  });

  it("rejects replaced runs, wrong tenants, and forged signatures", async () => {
    const { run, authorization } = await fixture();
    const foreignToken = await mintMcpRunToken({ runId: run.id, orgId: defaultIdGenerator() }, TEST_T3_ENCRYPTION_KEY);
    expect((await callTool("list_org_roles", {}, `Bearer ${foreignToken}`)).status).toBe(401);
    expect((await callTool("list_org_roles", {}, `${authorization}x`)).status).toBe(401);
    await env.DB.prepare("UPDATE agent_runs SET id = ? WHERE id = ?").bind(defaultIdGenerator(), run.id).run();
    expect((await callTool("list_org_roles", {}, authorization)).status).toBe(401);
  });

  it("applies live organisation allowlist overrides to every registration", async () => {
    const { authorization } = await fixture();
    const rolesPath = `/api/orgs/${DEFAULT_ORGANISATION_ID}/roles/marketing-assistant`;
    const response = await app.request(
      `https://bitig.test${rolesPath}`,
      {
        method: "PATCH",
        headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
        body: JSON.stringify({ toolAllowlist: ["list_org_roles"] }),
      },
      env,
    );
    expect(response.status).toBe(200);
    const allowed = await callTool("list_org_roles", {}, authorization);
    expect(allowed.status).toBe(200);
    expect(allowed.text).toContain("marketing-assistant");
    expect((await callTool("get_task", {}, authorization)).text).toContain('"isError":true');
  });
});
