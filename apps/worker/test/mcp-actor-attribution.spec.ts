import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  CreatedMcpTokenSchema,
  DEFAULT_ORGANISATION_ID,
  defaultIdGenerator,
  type McpTokenTransport,
  type Task,
} from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { TEST_AUTH_HEADER, TEST_MCP_TOKEN, TEST_MCP_URL_TOKEN } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { BASE_URL, createMcpClient, toolJson, type CreateMcpClientOptions } from "./helpers/mcp-client";

interface AttributedTask {
  readonly id: string;
  readonly code: string;
  readonly createdBy?: string;
  readonly startedBy?: string;
  readonly completedBy?: string;
  readonly updatedBy?: string;
  readonly activity?: readonly {
    readonly action: string;
    readonly actor: string;
    readonly fromStatus?: string;
    readonly toStatus?: string;
  }[];
}

async function issueManagedToken(label: string, transport: McpTokenTransport): Promise<string> {
  const response = await exports.default.fetch(
    new Request(`${BASE_URL}/api/mcp-tokens`, {
      method: "POST",
      headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
      body: JSON.stringify({ label, transport, expiresAt: null }),
    }),
  );
  expect(response.status).toBe(201);
  return CreatedMcpTokenSchema.parse(await response.json()).token;
}

async function approveTask(taskId: string): Promise<void> {
  const response = await exports.default.fetch(
    new Request(`${BASE_URL}/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
      body: JSON.stringify({ pendingApproval: null }),
    }),
  );
  expect(response.status).toBe(200);
}

describe("Per-request MCP actor attribution in a shared Worker isolate (#BIT-392)", () => {
  const openClients: Client[] = [];

  async function connectClient(
    token: string = TEST_MCP_TOKEN,
    urlToken?: string,
    options?: CreateMcpClientOptions,
  ): Promise<Client> {
    const { client, transport } = createMcpClient(token, urlToken, options);
    openClients.push(client);
    await client.connect(transport);
    return client;
  }

  beforeEach(async () => {
    await applyD1Migrations(env.DB);
  });

  afterEach(async () => {
    while (openClients.length > 0) {
      const client = openClients.pop();
      try {
        await client?.close();
      } catch {
        // Ignore transport close errors in stateless mode.
      }
    }
  });

  it("credits interleaved actions from two clients in the same isolate to each acting client, and anonymous requests to mcp", async () => {
    const claudeToken = await issueManagedToken("claude-code", "bearer");
    const antigravityToken = await issueManagedToken("antigravity-client", "bearer");

    // Connect both clients in the same Worker isolate so antigravity initializes AFTER claude.
    const claude = await connectClient(claudeToken, undefined, { clientName: "claude-code" });
    const antigravity = await connectClient(antigravityToken, undefined, { clientName: "antigravity-client" });
    const anonymous = await connectClient(TEST_MCP_TOKEN, undefined, { clientName: "leaked-init-name" });

    const projectRes = await claude.callTool({
      name: "create_project",
      arguments: { name: "Isolate Attribution", key: "ISO" },
    });
    expect(projectRes.isError).toBeFalsy();
    const project = toolJson(projectRes) as { id: string };

    // Turn 1: claude-code creates task (must not receive antigravity-client's later initialize name)
    const createdRes = await claude.callTool({
      name: "add_task",
      arguments: { projectId: project.id, title: "Shared isolate task" },
    });
    expect(createdRes.isError).toBeFalsy();
    const created = toolJson(createdRes) as AttributedTask;
    expect(created.createdBy).toBe("claude-code");
    expect(created.updatedBy).toBe("claude-code");

    await approveTask(created.id);

    // Turn 2: antigravity-client starts the task and writes a plan
    const startedRes = await antigravity.callTool({
      name: "update_task",
      arguments: { id: created.code, status: "in_progress" },
    });
    expect(startedRes.isError).toBeFalsy();
    const started = toolJson(startedRes) as AttributedTask;
    expect(started.startedBy).toBe("antigravity-client");
    expect(started.updatedBy).toBe("antigravity-client");

    const planRes = await antigravity.callTool({
      name: "set_plan",
      arguments: { task: created.code, steps: ["First step", "Second step"] },
    });
    expect(planRes.isError).toBeFalsy();
    expect((toolJson(planRes) as AttributedTask).updatedBy).toBe("antigravity-client");

    // Turn 3: claude-code ticks step 1
    const stepRes = await claude.callTool({
      name: "set_plan_step",
      arguments: { task: created.code, index: 1, status: "done" },
    });
    expect(stepRes.isError).toBeFalsy();
    expect((toolJson(stepRes) as AttributedTask).updatedBy).toBe("claude-code");

    // Turn 4: anonymous client with no headers, no managed token label, and no user-agent acts right after
    const anonTaskRes = await anonymous.callTool({
      name: "add_task",
      arguments: { projectId: project.id, title: "Anonymous follow-up" },
    });
    expect(anonTaskRes.isError).toBeFalsy();
    const anonTask = toolJson(anonTaskRes) as AttributedTask;
    expect(anonTask.createdBy).toBe("mcp");
    expect(anonTask.updatedBy).toBe("mcp");
    expect(anonTask.activity).toEqual([expect.objectContaining({ action: "created", actor: "mcp", toStatus: "todo" })]);

    // Turn 5: antigravity-client completes the first task
    const completedRes = await antigravity.callTool({
      name: "complete_task",
      arguments: { id: created.code },
    });
    expect(completedRes.isError).toBeFalsy();
    const completed = toolJson(completedRes) as AttributedTask;
    expect(completed.completedBy).toBe("antigravity-client");
    expect(completed.updatedBy).toBe("antigravity-client");

    const mcpEntries = (completed.activity ?? [])
      .filter((entry) => entry.actor === "claude-code" || entry.actor === "antigravity-client")
      .map((entry) => ({ action: entry.action, actor: entry.actor }));
    expect(mcpEntries).toEqual([
      { action: "created", actor: "claude-code" },
      { action: "status_changed", actor: "antigravity-client" },
      { action: "updated", actor: "antigravity-client" },
      { action: "updated", actor: "claude-code" },
      { action: "completed", actor: "antigravity-client" },
    ]);
  });

  it("enforces per-request precedence: agent headers > managed token label > user-agent > mcp", async () => {
    const bearerLabelToken = await issueManagedToken("managed-bearer-agent", "bearer");
    const queryLabelToken = await issueManagedToken("managed-query-agent", "query");

    const setupClient = await connectClient(TEST_MCP_TOKEN);
    const project = toolJson(
      await setupClient.callTool({ name: "create_project", arguments: { name: "Precedence", key: "PRC" } }),
    ) as { id: string };

    // 1. Agent header beats managed token label and User-Agent
    const headerClient = await connectClient(bearerLabelToken, undefined, {
      clientName: "init-ignored-on-stateless-post",
      headers: {
        "X-Bitig-Agent": "header-agent",
        "User-Agent": "codex-cli/1.4.0",
      },
    });
    const t1 = toolJson(
      await headerClient.callTool({ name: "add_task", arguments: { projectId: project.id, title: "T1" } }),
    ) as Task;
    expect(t1.createdBy).toBe("header-agent");

    // 2. Managed bearer token label beats User-Agent
    const bearerLabelClient = await connectClient(bearerLabelToken, undefined, {
      headers: { "User-Agent": "codex-cli/1.4.0" },
    });
    const t2 = toolJson(
      await bearerLabelClient.callTool({ name: "add_task", arguments: { projectId: project.id, title: "T2" } }),
    ) as Task;
    expect(t2.createdBy).toBe("managed-bearer-agent");

    // 3. Managed ?token= query token label beats User-Agent
    const queryLabelClient = await connectClient(TEST_MCP_TOKEN, queryLabelToken, {
      headers: { "User-Agent": "codex-cli/1.4.0" },
    });
    const t3 = toolJson(
      await queryLabelClient.callTool({ name: "add_task", arguments: { projectId: project.id, title: "T3" } }),
    ) as Task;
    expect(t3.createdBy).toBe("managed-query-agent");

    // 4. Non-generic User-Agent is used when no agent header or managed token label is present
    const uaClient = await connectClient(TEST_MCP_TOKEN, undefined, {
      headers: { "User-Agent": "codex-cli/1.4.0" },
    });
    const t4 = toolJson(
      await uaClient.callTool({ name: "add_task", arguments: { projectId: project.id, title: "T4" } }),
    ) as Task;
    expect(t4.createdBy).toBe("codex-cli");

    // 5. Generic User-Agent and legacy query/bearer tokens with no identity record as mcp
    const genericUaClient = await connectClient(TEST_MCP_TOKEN, TEST_MCP_URL_TOKEN, {
      headers: { "User-Agent": "undici/6.19.8" },
    });
    const t5 = toolJson(
      await genericUaClient.callTool({ name: "add_task", arguments: { projectId: project.id, title: "T5" } }),
    ) as Task;
    expect(t5.createdBy).toBe("mcp");
  });

  it("credits worker MCP hooks (request_approval) to the current request actor and falls back to mcp", async () => {
    const claudeHeader = await connectClient(TEST_MCP_TOKEN, undefined, {
      clientName: "claude-code",
      headers: { "X-Bitig-Agent": "claude-code" },
    });
    const antigravityHeader = await connectClient(TEST_MCP_TOKEN, undefined, {
      clientName: "antigravity-client",
      headers: { "X-Agent-Name": "antigravity-client" },
    });
    const anonymous = await connectClient(TEST_MCP_TOKEN, undefined, { clientName: "should-not-leak" });

    const project = toolJson(
      await claudeHeader.callTool({ name: "create_project", arguments: { name: "Hook Attribution", key: "HOK" } }),
    ) as { id: string };

    const taskA = toolJson(
      await claudeHeader.callTool({ name: "add_task", arguments: { projectId: project.id, title: "Task A" } }),
    ) as AttributedTask;
    const taskB = toolJson(
      await antigravityHeader.callTool({ name: "add_task", arguments: { projectId: project.id, title: "Task B" } }),
    ) as AttributedTask;
    expect(taskA.createdBy).toBe("claude-code");
    expect(taskB.createdBy).toBe("antigravity-client");

    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();
    for (const [index, task] of [taskA, taskB].entries()) {
      await store.saveAgentRun({
        id: defaultIdGenerator(),
        taskId: task.id,
        t3ProjectId: "t3-project",
        threadId: `thread-${String(index)}`,
        workspaceStrategy: "worktree",
        state: "working",
        startedBy: "test",
        startedAt: now,
        updatedAt: now,
      });
    }

    // claude-code requests approval on Task A (even though antigravity-client connected later)
    const approvalA = await claudeHeader.callTool({
      name: "request_approval",
      arguments: { task: taskA.code, gate: "delete_files", action: "Delete old file", reason: "Cleanup" },
    });
    expect(approvalA.isError).toBeFalsy();
    const afterApprovalA = toolJson(
      await claudeHeader.callTool({ name: "get_task", arguments: { id: taskA.code } }),
    ) as AttributedTask;
    expect(afterApprovalA.updatedBy).toBe("claude-code");

    // anonymous client requests approval on Task B — must record mcp, never claude-code or antigravity-client
    const approvalB = await anonymous.callTool({
      name: "request_approval",
      arguments: { task: taskB.code, gate: "delete_files", action: "Delete unused helper", reason: "Cleanup" },
    });
    expect(approvalB.isError).toBeFalsy();
    const afterApprovalB = toolJson(
      await anonymous.callTool({ name: "get_task", arguments: { id: taskB.code } }),
    ) as AttributedTask;
    expect(afterApprovalB.updatedBy).toBe("mcp");
  });
});
