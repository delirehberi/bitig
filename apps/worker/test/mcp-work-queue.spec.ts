import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { D1WorkQueueStore, T3D1Store } from "@bitig/storage-d1";
import { encryptT3Token } from "../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";
import { resetD1Schema } from "./helpers/d1-migrations";
import { BASE_URL, createMcpClient, toolJson } from "./helpers/mcp-client";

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

  it("plans a work queue with no writes, queues approved tasks while leaving pending tasks out, and lists open and closed queues (#BIT-204)", async () => {
    const { client, transport } = createMcpClient();
    activeClient = client;
    await client.connect(transport);

    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const queueStore = new D1WorkQueueStore(env.DB, DEFAULT_ORGANISATION_ID);

    // Enable AI router settings to verify plan_work_queue does not route or write profiles
    const encrypted = await encryptT3Token("router-secret", TEST_T3_ENCRYPTION_KEY);
    await store.saveAiRouterSettings({
      baseUrl: "https://router.invalid.test/ai/run",
      model: "@cf/test/router",
      apiStyle: "cloudflare-run",
      encryptedApiToken: encrypted.ciphertext,
      tokenIv: encrypted.iv,
      tokenLast4: "cret",
      enabled: true,
    });

    // Create project BIT over REST and bind it to a T3 project mapping
    const projRes = await exports.default.fetch(
      new Request(`${BASE_URL}/api/projects`, {
        method: "POST",
        headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig Queue Project", key: "BIT" }),
      }),
    );
    expect(projRes.status).toBe(201);
    const proj = await projRes.json<{ id: string }>();
    await store.upsertProjectMapping({
      projectId: proj.id,
      hostId: null,
      t3ProjectId: "t3-bit",
      t3ProjectTitle: "Bitig",
    });

    // BIT-1 and BIT-2 created over REST (approved), BIT-3 created over MCP (pendingApproval: true)
    const t1Res = await exports.default.fetch(
      new Request(`${BASE_URL}/api/tasks`, {
        method: "POST",
        headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: proj.id, title: "Approved Task 1" }),
      }),
    );
    expect(t1Res.status).toBe(201);
    const t1 = await t1Res.json<{ id: string }>();

    const t2Res = await exports.default.fetch(
      new Request(`${BASE_URL}/api/tasks`, {
        method: "POST",
        headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: proj.id, title: "Approved Task 2", dependsOn: [t1.id] }),
      }),
    );
    expect(t2Res.status).toBe(201);

    const addPendingRes = await client.callTool({
      name: "add_task",
      arguments: { projectId: proj.id, title: "Pending Agent Task 3" },
    });
    expect(addPendingRes.isError).toBeFalsy();
    const t3 = toolJson(addPendingRes) as {
      id: string;
      code: string;
      pendingApproval?: boolean;
    };
    expect(t3.code).toBe("BIT-3");
    expect(t3.pendingApproval).toBe(true);

    // 1. plan_work_queue returns the plan with no writes (no router profiles saved, no queues created)
    const planRes = await client.callTool({
      name: "plan_work_queue",
      arguments: { prompt: "Start BIT-1 to BIT-3" },
    });
    expect(planRes.isError).toBeFalsy();
    const plan = toolJson(planRes) as {
      rows: { code: string; classification: string; queueable: boolean }[];
      routing: { enabled: boolean; attempted: number; failed: number };
    };
    expect(plan.routing).toEqual({ enabled: false, attempted: 0, failed: 0 });
    expect(plan.rows).toEqual([
      expect.objectContaining({ code: "BIT-1", classification: "ready", queueable: true }),
      expect.objectContaining({ code: "BIT-2", classification: "after_queued_task", queueable: true }),
      expect.objectContaining({ code: "BIT-3", classification: "needs_approval", queueable: false }),
    ]);
    expect(await store.listTaskRunProfiles()).toEqual([]);
    expect(await queueStore.listQueues({ openOnly: false })).toEqual([]);

    // 2. Calling queue_tasks with ONLY a pending-approval task returns nothing_to_queue and does not approve it
    const nothingRes = await client.callTool({
      name: "queue_tasks",
      arguments: {
        prompt: "Try queueing BIT-3 only",
        items: ["BIT-3"],
        approvals: ["BIT-3"],
      },
    });
    expect(nothingRes.isError).toBeFalsy();
    const nothingBody = toolJson(nothingRes) as {
      queued: boolean;
      reason: string;
      plan: { rows: { code: string; classification: string; queueable: boolean }[] };
    };
    expect(nothingBody.queued).toBe(false);
    expect(nothingBody.reason).toBe("nothing_to_queue");
    expect(nothingBody.plan.rows).toEqual([
      expect.objectContaining({ code: "BIT-3", classification: "needs_approval", queueable: false }),
    ]);

    // Verify BIT-3 is still pendingApproval in storage
    const checkT3Res = await client.callTool({ name: "get_task", arguments: { id: "BIT-3" } });
    expect(toolJson(checkT3Res)).toMatchObject({
      id: t3.id,
      pendingApproval: true,
    });

    // 3. queue_tasks with BIT-1, BIT-2, BIT-3 queues BIT-1 and BIT-2 under a lane umbrella, leaving BIT-3 out
    const queueRes = await client.callTool({
      name: "queue_tasks",
      arguments: {
        prompt: "Start BIT-1 to BIT-3",
        items: ["BIT-1", "BIT-2", "BIT-3"],
        approvals: ["BIT-3"],
      },
    });
    expect(queueRes.isError).toBeFalsy();
    const queued = toolJson(queueRes) as {
      queued: boolean;
      approved: string[];
      queue: { id: string; state: string; entries: { taskCode: string; state: string }[] };
      umbrellas: { title: string; children: string[] }[];
    };
    expect(queued.queued).toBe(true);
    expect(queued.approved).toEqual([]);
    expect(queued.queue.state).toBe("active");
    expect(queued.queue.entries.map((e) => e.taskCode)).toEqual(["BIT-1", "BIT-2"]);
    expect(queued.umbrellas).toEqual([
      expect.objectContaining({ title: "Queue: BIT-1..BIT-2", children: ["BIT-1", "BIT-2"] }),
    ]);

    // BIT-3 still has pendingApproval: true and no parentId
    const checkT3AfterQueue = await client.callTool({ name: "get_task", arguments: { id: "BIT-3" } });
    const t3After = toolJson(checkT3AfterQueue) as {
      pendingApproval?: boolean;
      parentId?: string;
    };
    expect(t3After.pendingApproval).toBe(true);
    expect(t3After.parentId).toBeUndefined();

    // 4. list_work_queues returns active queue; after cancelling, open-only omits it and includeClosed includes it
    const listOpenRes = await client.callTool({
      name: "list_work_queues",
      arguments: {},
    });
    expect(listOpenRes.isError).toBeFalsy();
    const openQueues = toolJson(listOpenRes, "[]") as {
      id: string;
      state: string;
      entries: { taskCode: string }[];
    }[];
    expect(openQueues).toHaveLength(1);
    expect(openQueues[0]?.id).toBe(queued.queue.id);
    expect(openQueues[0]?.entries.map((e) => e.taskCode)).toEqual(["BIT-1", "BIT-2"]);

    // Cancel the queue over REST
    const cancelRes = await exports.default.fetch(
      new Request(`${BASE_URL}/api/work-queues/${queued.queue.id}/cancel`, {
        method: "POST",
        headers: { Authorization: TEST_AUTH_HEADER },
      }),
    );
    expect(cancelRes.status).toBe(200);

    const listOpenAfterCancel = await client.callTool({
      name: "list_work_queues",
      arguments: {},
    });
    expect(toolJson(listOpenAfterCancel, "[]")).toEqual([]);

    const listClosedRes = await client.callTool({
      name: "list_work_queues",
      arguments: { includeClosed: true },
    });
    const allQueues = toolJson(listClosedRes, "[]") as {
      id: string;
      state: string;
    }[];
    expect(allQueues).toEqual([expect.objectContaining({ id: queued.queue.id, state: "cancelled" })]);
  });
});
