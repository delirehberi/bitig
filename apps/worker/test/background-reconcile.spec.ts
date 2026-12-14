import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type AgentRunState } from "@bitig/core";
import { D1Storage, D1WorkQueueStore, T3D1Store } from "@bitig/storage-d1";
import { runScheduledActiveRunReconciliation } from "../src/background";
import { encryptT3Token } from "../src/t3/crypto";
import { listT3RunsLive } from "../src/t3/service";
import { TEST_T3_ENCRYPTION_KEY } from "./constants";
import { resetD1Schema } from "./helpers/d1-migrations";

const TEST_TOKEN = "reconcile-test-token";
const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.now();
const ORG_QUEUED = "01a10000-0000-7000-8000-0000000000a1";
const ORG_IDLE = "01a10000-0000-7000-8000-0000000000a2";
const ORG_FAILING = "01a10000-0000-7000-8000-0000000000a3";
const SESSION_HEADER = "reconcile-session";

interface OrgSeed {
  readonly orgId: string;
  readonly key: string;
  readonly hostId: string;
  readonly runState: AgentRunState;
  readonly runUpdatedAt: number;
  readonly withWorkQueue?: boolean;
}

/** Creates an organisation with a connected T3 host, one project, one task and one agent run. */
async function seedOrg(seed: OrgSeed): Promise<void> {
  if (seed.orgId !== DEFAULT_ORGANISATION_ID) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO organisations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(seed.orgId, seed.key, seed.key.toLowerCase(), NOW, NOW)
      .run();
  }
  const store = new T3D1Store(env.DB, seed.orgId);
  const storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId: seed.orgId });
  const encrypted = await encryptT3Token(TEST_TOKEN, TEST_T3_ENCRYPTION_KEY);
  await store.saveConnection({
    id: seed.hostId,
    orgId: seed.orgId,
    mcpUrl: `https://${seed.hostId}.test/mcp`,
    issuer: `https://${seed.hostId}.test`,
    clientId: "test",
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: "mcp:tools",
    expiresAt: NOW + HOUR_MS,
    now: NOW,
  });
  const project = await storage.createProject({ name: seed.key, key: seed.key });
  await store.upsertProjectMapping({
    projectId: project.id,
    hostId: seed.hostId,
    t3ProjectId: `project-${seed.key}`,
    t3ProjectTitle: seed.key,
  });
  const task = await storage.saveTask({ projectId: project.id, title: `${seed.key} task` });
  await store.saveAgentRun({
    id: defaultIdGenerator(),
    taskId: task.id,
    hostId: seed.hostId,
    t3ProjectId: `project-${seed.key}`,
    threadId: `thread-${seed.hostId}`,
    state: seed.runState,
    startedAt: NOW,
    updatedAt: seed.runUpdatedAt,
  });
  if (seed.withWorkQueue) {
    const queues = new D1WorkQueueStore(env.DB, seed.orgId);
    const created = await queues.createQueue({
      id: defaultIdGenerator(),
      prompt: "queue",
      createdBy: "test",
      now: NOW,
    });
    await queues.transitionQueue(created.id, "active", NOW);
  }
}

function idlePayload(hostId: string, name: string): unknown {
  const thread = {
    threadId: `thread-${hostId}`,
    status: "idle",
    activeRunId: null,
    pendingRequestCount: 0,
    pendingBackgroundTasks: [],
    settled: true,
  };
  if (name === "t3_thread_list") return { threads: [thread] };
  if (name === "t3_thread_read") return { thread, recentRuns: [{ status: "completed" }], items: [], hasMore: false };
  return { ok: true };
}

/**
 * Fake T3 MCP host. Every thread it lists is idle with no pending requests, so a run that was
 * working is reconciled to `finished`. Records `<hostId>:<tool>` for each tool call.
 */
function idleT3Host(calls: string[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "DELETE") return new Response(null, { status: 204 });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const body = await request.json<{
      id?: number | string;
      method: string;
      params?: { name: string; arguments: Record<string, unknown> };
    }>();
    const headers = { "mcp-session-id": SESSION_HEADER };
    if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers });
    if (body.method === "initialize")
      return Response.json(
        {
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "reconcile-test", version: "1" },
          },
        },
        { headers },
      );
    const hostId = new URL(request.url).hostname.split(".")[0] ?? "";
    const name = body.params?.name ?? "";
    calls.push(`${hostId}:${name}`);
    const payload = idlePayload(hostId, name);
    return Response.json(
      { jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } },
      { headers },
    );
  };
}

const PENDING_QUESTION = {
  requestId: "req-cron-1",
  questions: [
    {
      id: "q-deploy",
      header: "Target",
      question: "Deploy to staging first?",
      options: [{ label: "Yes" }, { label: "No" }],
    },
  ],
};

function waitingThread(hostId: string) {
  return {
    threadId: `thread-${hostId}`,
    status: "waiting",
    activeRunId: null,
    pendingRequestCount: 1,
    pendingBackgroundTasks: [],
    settled: false,
  };
}

function waitingPayload(hostId: string, name: string, action: unknown): unknown {
  if (name === "t3_thread_list") return { threads: [waitingThread(hostId)] };
  if (name !== "t3_pending_request") return { ok: true };
  return action === "list" ? { requestIds: ["req-cron-1"] } : PENDING_QUESTION;
}

/** A T3 host whose one thread waits on a question, recording each tool call as `host:tool`. */
function createWaitingHost(calls: string[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "DELETE") return new Response(null, { status: 204 });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const body = await request.json<{
      id?: number | string;
      method: string;
      params?: { name: string; arguments: Record<string, unknown> };
    }>();
    const headers = { "mcp-session-id": SESSION_HEADER };
    if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers });
    const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result }, { headers });
    if (body.method === "initialize") {
      const serverInfo = { name: "reconcile-test", version: "1" };
      return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo });
    }
    const hostId = new URL(request.url).hostname.split(".")[0] ?? "";
    const name = body.params?.name ?? "";
    calls.push(`${hostId}:${name}`);
    const payload = waitingPayload(hostId, name, body.params?.arguments.action);
    return reply({ content: [{ type: "text", text: JSON.stringify(payload) }] });
  };
}

describe("Active-run reconciliation (BIT-251)", () => {
  beforeEach(async () => {
    await resetD1Schema(env.DB);
  });

  it("reconciles an org with an active run and no work queue, marking an idle thread finished", async () => {
    await seedOrg({
      orgId: DEFAULT_ORGANISATION_ID,
      key: "ACTIVE",
      hostId: "host-active",
      runState: "working",
      runUpdatedAt: NOW,
    });
    const calls: string[] = [];

    await runScheduledActiveRunReconciliation(env, { fetchFn: idleT3Host(calls) });

    const runs = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listAgentRuns();
    expect(runs.map((run) => run.state)).toEqual(["finished"]);
    expect(calls).toContain("host-active:t3_thread_list");
  });

  it("skips orgs that have an open work queue and orgs whose runs have all settled", async () => {
    await seedOrg({
      orgId: ORG_QUEUED,
      key: "QUEUED",
      hostId: "host-queued",
      runState: "working",
      runUpdatedAt: NOW,
      withWorkQueue: true,
    });
    await seedOrg({ orgId: ORG_IDLE, key: "IDLE", hostId: "host-idle", runState: "finished", runUpdatedAt: NOW });
    await seedOrg({
      orgId: DEFAULT_ORGANISATION_ID,
      key: "ACTIVE",
      hostId: "host-active",
      runState: "waiting_for_approval",
      runUpdatedAt: NOW,
    });
    const reconciled: string[] = [];

    await runScheduledActiveRunReconciliation(env, {
      fetchFn: idleT3Host([]),
      reconcile: (orgId) => {
        reconciled.push(orgId);
        return Promise.resolve();
      },
    });

    expect(reconciled).toEqual([DEFAULT_ORGANISATION_ID]);
  });

  it("reconciles an org whose only run is paused until a provider resets, so the cron can resume it (#BIT-299)", async () => {
    await seedOrg({
      orgId: DEFAULT_ORGANISATION_ID,
      key: "PAUSED",
      hostId: "host-paused",
      runState: "limited",
      runUpdatedAt: NOW,
    });
    const reconciled: string[] = [];

    await runScheduledActiveRunReconciliation(env, {
      fetchFn: idleT3Host([]),
      reconcile: (orgId) => {
        reconciled.push(orgId);
        return Promise.resolve();
      },
    });

    expect(reconciled).toEqual([DEFAULT_ORGANISATION_ID]);
  });

  it("keeps reconciling other organisations when one organisation fails", async () => {
    // The failing organisation's run is older, so it is reconciled first.
    await seedOrg({
      orgId: ORG_FAILING,
      key: "FAILING",
      hostId: "host-failing",
      runState: "working",
      runUpdatedAt: NOW - HOUR_MS,
    });
    await seedOrg({
      orgId: DEFAULT_ORGANISATION_ID,
      key: "ACTIVE",
      hostId: "host-active",
      runState: "working",
      runUpdatedAt: NOW,
    });
    const reconciled: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      await runScheduledActiveRunReconciliation(env, {
        fetchFn: idleT3Host([]),
        reconcile: async (orgId, t3) => {
          reconciled.push(orgId);
          if (orgId === ORG_FAILING) throw new Error("T3 host exploded");
          await listT3RunsLive(t3);
        },
      });

      expect(reconciled).toEqual([ORG_FAILING, DEFAULT_ORGANISATION_ID]);
      expect(errorSpy).toHaveBeenCalledWith(
        "scheduled active run reconciliation failed",
        expect.objectContaining({ orgId: ORG_FAILING }),
      );
    } finally {
      errorSpy.mockRestore();
    }

    const healthyRuns = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listAgentRuns();
    expect(healthyRuns.map((run) => run.state)).toEqual(["finished"]);
    const failingRuns = await new T3D1Store(env.DB, ORG_FAILING).listAgentRuns();
    expect(failingRuns.map((run) => run.state)).toEqual(["working"]);
  });

  it("syncs a pending T3 interactive question into task.needsHuman in one scheduled cycle without opening the task (#BIT-255)", async () => {
    await seedOrg({
      orgId: DEFAULT_ORGANISATION_ID,
      key: "ASK",
      hostId: "host-ask",
      runState: "working",
      runUpdatedAt: NOW,
    });
    const calls: string[] = [];

    const waitingHost = createWaitingHost(calls);

    await runScheduledActiveRunReconciliation(env, { fetchFn: waitingHost });

    const runs = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listAgentRuns();
    expect(runs.map((run) => run.state)).toEqual(["waiting_for_approval"]);
    const storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId: DEFAULT_ORGANISATION_ID });
    const tasks = await storage.getTasks();
    expect(tasks[0]?.needsHuman).toBe("Target: Deploy to staging first?");
    expect(tasks[0]?.updatedBy).toBe("bitig");
    expect(calls).toContain("host-ask:t3_pending_request");
  });
});
