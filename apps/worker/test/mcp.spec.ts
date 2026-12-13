import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { TEST_MCP_TOKEN, TEST_MCP_URL_TOKEN } from "./constants";
import { resetD1Schema } from "./helpers/d1-migrations";
import { BASE_URL, createMcpClient, toolJson } from "./helpers/mcp-client";

describe("Remote MCP Authentication", () => {
  it("rejects unauthenticated requests to /mcp with 401", async () => {
    const res = await exports.default.fetch(new Request(`${BASE_URL}/mcp`, { method: "POST" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer realm="bitig-mcp"');
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("rejects requests with invalid Bearer token", async () => {
    const res = await exports.default.fetch(
      new Request(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer realm="bitig-mcp"');
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("rejects requests using Basic Auth credentials on /mcp", async () => {
    const res = await exports.default.fetch(
      new Request(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: { Authorization: `Basic ${btoa("admin:secret123")}` },
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer realm="bitig-mcp"');
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("rejects requests with empty Bearer header", async () => {
    const res = await exports.default.fetch(
      new Request(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: { Authorization: "Bearer " },
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer realm="bitig-mcp"');
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });
});

describe("Remote MCP URL token", () => {
  const postMcp = (query: string, headers?: Record<string, string>) =>
    exports.default.fetch(new Request(`${BASE_URL}/mcp${query}`, { method: "POST", ...(headers ? { headers } : {}) }));

  it("connects with ?token= and no Authorization header", async () => {
    const { client, transport } = createMcpClient(TEST_MCP_TOKEN, TEST_MCP_URL_TOKEN);
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(0);
    } finally {
      await client.close();
    }
  });

  it("rejects a wrong URL token", async () => {
    const res = await postMcp("?token=wrong-token");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer realm="bitig-mcp"');
  });

  it("does not accept the header token in the URL", async () => {
    const res = await postMcp(`?token=${TEST_MCP_TOKEN}`);
    expect(res.status).toBe(401);
  });

  it("ignores the URL token when an Authorization header is sent", async () => {
    const res = await postMcp(`?token=${TEST_MCP_URL_TOKEN}`, { Authorization: "Bearer wrong-token" });
    expect(res.status).toBe(401);
  });
});

describe("Remote MCP Protocol & Tool Execution", () => {
  let activeClient: Client | undefined;

  beforeEach(async () => {
    await resetD1Schema(env.DB);
  });

  afterEach(async () => {
    if (activeClient) {
      try {
        await activeClient.close();
      } catch {
        // ignore error on close
      }
      activeClient = undefined;
    }
  });

  it("lists all registered Bitig tools", async () => {
    const { client, transport } = createMcpClient();
    activeClient = client;
    await client.connect(transport);

    const { tools } = await client.listTools();
    const toolNames = tools.map((t) => t.name).sort();

    expect(toolNames).toEqual([
      "add_attachment",
      "add_comment",
      "add_task",
      "backfill_ticket_codes",
      "complete_task",
      "create_project",
      "create_webhook",
      "delete_attachment",
      "delete_comment",
      "delete_project",
      "delete_task",
      "delete_webhook",
      "get_attachment",
      "get_task",
      "handoff_task",
      "list_attachments",
      "list_comments",
      "list_legacy_hierarchy_inventory",
      "list_org_roles",
      "list_projects",
      "list_run_levels",
      "list_tasks",
      "list_webhooks",
      "list_work_queues",
      "memory_get",
      "memory_search",
      "memory_verify",
      "next_task",
      "plan_work_queue",
      "queue_tasks",
      "report_checks",
      "report_child_merge",
      "report_t3_git_metadata",
      "report_umbrella_base_sync",
      "request_approval",
      "resume_from_checkpoint",
      "save_checkpoint",
      "set_plan",
      "set_plan_step",
      "start_ready_children",
      "start_t3_thread",
      "suggest_run_profile",
      "sync_umbrella_from_base",
      "update_project",
      "update_task",
      "update_webhook",
    ]);
  });

  it("handles multiple stateless requests without session state", async () => {
    // Client 1 creates a project
    const client1Setup = createMcpClient();
    await client1Setup.client.connect(client1Setup.transport);

    const createRes = await client1Setup.client.callTool({
      name: "create_project",
      arguments: { name: "Stateless Project" },
    });
    expect(createRes.isError).toBeFalsy();
    const proj = toolJson(createRes) as { id: string };
    await client1Setup.client.close();

    // Client 2 lists projects in a new connection and finds the project
    const client2Setup = createMcpClient();
    activeClient = client2Setup.client;
    await client2Setup.client.connect(client2Setup.transport);

    const listRes = await client2Setup.client.callTool({
      name: "list_projects",
      arguments: {},
    });
    expect(listRes.isError).toBeFalsy();
    const list = toolJson(listRes, "[]") as { id: string }[];
    expect(list.some((p) => p.id === proj.id)).toBe(true);
  });
});
