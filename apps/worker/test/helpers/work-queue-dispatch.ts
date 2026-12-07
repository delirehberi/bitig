import { env } from "cloudflare:workers";
import {
  DEFAULT_ORGANISATION_ID,
  RealtimeEventSchema,
  defaultIdGenerator,
  type RealtimeEvent,
  type AgentRun,
  type Task,
  type WorkQueueEntry,
} from "@bitig/core";
import { D1Storage, D1WorkQueueStore, T3D1Store } from "@bitig/storage-d1";
import { encryptT3Token } from "../../src/t3/crypto";
import { type T3ServiceDeps } from "../../src/t3/service";
import { dispatchWorkQueues } from "../../src/work-queue/dispatcher";
import { TEST_T3_ENCRYPTION_KEY } from "../constants";
import { resetD1Schema } from "./d1-migrations";

export const HOST_ID = "queue-host";

export const SECOND_HOST_ID = "other-host";

const TEST_TOKEN = "queue-test-token";

export const HOUR_MS = 60 * 60 * 1000;

export const NOW = Date.UTC(2026, 10, 16, 12);

const SELECTION = { providerInstanceId: "test-provider", model: "test-model" };

interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

type ToolOverride = { isError?: boolean; payload?: unknown; text?: string } | undefined;

export let store: T3D1Store;

export let queues: D1WorkQueueStore;

export let storage: D1Storage;

export let deps: T3ServiceDeps;

export let calls: ToolCall[];

export let events: RealtimeEvent[];

/** Knobs a test turns to change how the fake host and clock behave. */
export const sim: {
  offline: boolean;
  launchError: string | undefined;
  onToolCall: ((name: string, args: Record<string, unknown>) => ToolOverride) | undefined;
  tick: number;
} = { offline: false, launchError: undefined, onToolCall: undefined, tick: 0 };

interface RpcRequest {
  id?: number | string;
  method: string;
  params?: { name: string; arguments: Record<string, unknown> };
}

const MCP_HEADERS = { "mcp-session-id": "queue-test-session" };

function rpcResult(id: RpcRequest["id"], result: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id, result }, { headers: MCP_HEADERS });
}

function toolResult(id: RpcRequest["id"], text: string, isError = false): Response {
  return rpcResult(id, { ...(isError ? { isError } : {}), content: [{ type: "text", text }] });
}

function defaultPayload(name: string): unknown {
  if (name === "t3_thread_launch") {
    return { threadId: `thread-${String(calls.length)}`, link: `https://t3.test/threads/${String(calls.length)}` };
  }
  if (name !== "orchestrator_capabilities") return { ok: true, threads: [] };
  const provider = { providerInstanceId: SELECTION.providerInstanceId, driverKind: "codex", canRunChildTask: true };
  return { providers: [{ ...provider, models: [{ id: SELECTION.model }] }] };
}

function overrideResult(id: RpcRequest["id"], override: NonNullable<ToolOverride>): Response {
  if (override.isError) return toolResult(id, override.text ?? "Error", true);
  return toolResult(id, override.text ?? JSON.stringify(override.payload ?? { ok: true }));
}

function answerTool(body: RpcRequest): Response {
  const name = body.params?.name ?? "";
  const args = body.params?.arguments ?? {};
  calls.push({ name, args });
  const override = sim.onToolCall?.(name, args);
  if (override) return overrideResult(body.id, override);
  if (name === "t3_thread_launch" && sim.launchError) return toolResult(body.id, sim.launchError, true);
  return toolResult(body.id, JSON.stringify(defaultPayload(name)));
}

/** A fake T3 MCP host driven by `sim`, recording each tool call in `calls`. */
function createQueueHost(): typeof fetch {
  return async (input, init) => {
    if (sim.offline) throw new Error("Test host offline");
    const request = new Request(input, init);
    if (request.method === "DELETE") return new Response(null, { status: 204 });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const body = await request.json<RpcRequest>();
    if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers: MCP_HEADERS });
    if (body.method !== "initialize") return answerTool(body);
    const serverInfo = { name: "queue-test", version: "1" };
    return rpcResult(body.id, { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo });
  };
}

export const setUp = async () => {
  await resetD1Schema(env.DB);
  store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  queues = new D1WorkQueueStore(env.DB, DEFAULT_ORGANISATION_ID);
  storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId: DEFAULT_ORGANISATION_ID });
  calls = [];
  events = [];
  sim.offline = false;
  sim.launchError = undefined;
  sim.onToolCall = undefined;
  sim.tick = NOW;
  const fetchFn = createQueueHost();
  deps = {
    store,
    storage,
    encryptionKey: TEST_T3_ENCRYPTION_KEY,
    fetchFn,
    now: () => sim.tick,
    workQueue: { db: env.DB, orgId: DEFAULT_ORGANISATION_ID },
    dispatchingWorkQueue: true,
    publishRealtime: (event) => {
      events.push(RealtimeEventSchema.parse(event));
      return Promise.resolve();
    },
  };
  await host(HOST_ID);
};

export async function host(id: string): Promise<void> {
  const encrypted = await encryptT3Token(TEST_TOKEN, TEST_T3_ENCRYPTION_KEY);
  await store.saveConnection({
    id,
    orgId: DEFAULT_ORGANISATION_ID,
    mcpUrl: `https://${id}.test/mcp`,
    issuer: `https://${id}.test`,
    clientId: "test",
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: "mcp:tools",
    expiresAt: NOW + HOUR_MS,
    now: NOW,
  });
}

export async function task(key: string, hostId = HOST_ID): Promise<Task> {
  const project = await storage.createProject({ name: key, key });
  await store.upsertProjectMapping({
    projectId: project.id,
    hostId,
    t3ProjectId: `project-${key}`,
    t3ProjectTitle: key,
  });
  return storage.saveTask({ projectId: project.id, title: `${key} task` });
}

export async function queue(
  tasks: Task[],
  umbrellaTaskId?: string,
): Promise<{ id: string; entries: WorkQueueEntry[] }> {
  const created = await queues.createQueue({
    id: defaultIdGenerator(),
    prompt: "test queue",
    createdBy: "test",
    now: sim.tick,
  });
  const entries: WorkQueueEntry[] = [];
  for (const [position, candidate] of tasks.entries()) {
    entries.push(
      await queues.addEntry({
        id: defaultIdGenerator(),
        queueId: created.id,
        taskId: candidate.id,
        lane: candidate.projectId,
        position,
        resolvedSelection: SELECTION,
        umbrellaTaskId: umbrellaTaskId ?? null,
        now: sim.tick,
      }),
    );
  }
  await queues.transitionQueue(created.id, "active", sim.tick);
  return { id: created.id, entries };
}

export async function dispatch(): Promise<void> {
  await dispatchWorkQueues({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID, t3: deps });
}

export function launches(): ToolCall[] {
  return calls.filter((call) => call.name === "t3_thread_launch");
}

export async function runFor(taskId: string): Promise<AgentRun> {
  const run = await store.getAgentRunByTaskId(taskId);
  if (!run) throw new Error(`Expected a run for task ${taskId}`);
  return run;
}

export async function firstEntry(queueId: string): Promise<WorkQueueEntry> {
  const [entry] = await queues.listEntries(queueId);
  if (!entry) throw new Error(`Expected an entry in queue ${queueId}`);
  return entry;
}
