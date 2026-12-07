import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { DEFAULT_ORGANISATION_ID, type AgentRun, type Project, type Task } from "@bitig/core";
import { D1WorkQueueStore, T3D1Store } from "@bitig/storage-d1";
import { createApp } from "../../src/index";
import { encryptT3Token } from "../../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "../constants";
import { resetD1Schema } from "./d1-migrations";
import { createStubT3Host, HOST_ORIGIN, type StubT3Host } from "./stub-t3-host";

const BASE_URL = "https://bitig.test";
export const HOST_ID = "e2e-t3-host";
const HOST_MCP_URL = `${HOST_ORIGIN}/mcp`;
const T3_ACCESS_TOKEN = "e2e-t3-access-token";
const ONE_HOUR_MS = 60 * 60 * 1000;

const CHEAP_SELECTION = { providerInstanceId: "prov-a", model: "model-cheap" };
export const STANDARD_SELECTION = { providerInstanceId: "prov-a", model: "model-standard" };
export const STRONG_SELECTION = { providerInstanceId: "prov-a", model: "model-strong" };

export interface PlanResponse {
  parse: { items: { code: string }[]; fallback: string };
  rows: {
    code: string;
    classification: string;
    queueable: boolean;
    related?: string[];
    run?: { level: string | null; model: string | null; source: string };
  }[];
  lanes: {
    projectKey: string;
    needsQueueUmbrella: boolean;
    codes: string[];
    waves: { number: number; codes: string[]; skipped: { code: string; reason: string }[] }[];
  }[];
}

export interface QueueEntryResponse {
  id: string;
  taskId: string;
  taskCode?: string;
  position: number;
  lane: string;
  state: string;
  waitingReason: string | null;
  umbrellaTaskId: string | null;
  resolvedSelection: { providerInstanceId: string; model: string } | null;
}

interface QueueResponse {
  id: string;
  state: string;
  prompt: string;
  entries: QueueEntryResponse[];
}

export interface ConfirmResponse {
  queue: QueueResponse;
  umbrellas: { projectId: string; taskId: string; code?: string; title: string; children: string[] }[];
  approved: string[];
  plan: PlanResponse;
}

export interface StartReadyChildrenResult {
  started: { taskId: string; code: string; threadId: string }[];
  skipped: { taskId: string; code?: string; reason: string; blockingTaskCode?: string; detail?: string }[];
}

let app: ReturnType<typeof createApp>;
export let host: StubT3Host;
export let store: T3D1Store;
export let queueStore: D1WorkQueueStore;

export async function setUp(): Promise<void> {
  await resetD1Schema(env.DB);
  host = createStubT3Host();
  app = createApp({ t3Fetch: host.fetchFn });
  store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  queueStore = new D1WorkQueueStore(env.DB, DEFAULT_ORGANISATION_ID);

  const now = Date.now();
  const encrypted = await encryptT3Token(T3_ACCESS_TOKEN, TEST_T3_ENCRYPTION_KEY);
  await store.saveConnection({
    id: HOST_ID,
    orgId: DEFAULT_ORGANISATION_ID,
    mcpUrl: HOST_MCP_URL,
    issuer: HOST_ORIGIN,
    clientId: "bitig-e2e-client",
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: "mcp:tools",
    expiresAt: now + ONE_HOUR_MS,
    now,
  });
  await store.setRunLevelModel({ levelKey: "cheap", hostId: null, selection: CHEAP_SELECTION });
  await store.setRunLevelModel({ levelKey: "standard", hostId: null, selection: STANDARD_SELECTION });
  await store.setRunLevelModel({ levelKey: "strong", hostId: null, selection: STRONG_SELECTION });
}

export function request(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Authorization")) headers.set("Authorization", TEST_AUTH_HEADER);
  return Promise.resolve(app.request(`${BASE_URL}${path}`, { ...init, headers }, env));
}

export function postJson(path: string, body?: unknown): Promise<Response> {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export async function callMcp(
  name: string,
  args: Record<string, unknown>,
): Promise<{ isError?: boolean; text: string }> {
  const response = await app.request(
    `${BASE_URL}/mcp`,
    {
      method: "POST",
      headers: {
        Authorization: TEST_AUTH_HEADER,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    },
    env,
  );
  expect(response.status).toBe(200);
  return parseToolCall(await response.text());
}

function parseToolCall(raw: string): { isError?: boolean; text: string } {
  const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
  const rpc = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
    result?: { isError?: boolean; content?: { text?: string }[] };
  };
  const result: { isError?: boolean; text: string } = {
    text: rpc.result?.content?.[0]?.text ?? raw,
  };
  if (rpc.result?.isError !== undefined) {
    result.isError = rpc.result.isError;
  }
  return result;
}

export async function createMappedProject(name: string, key: string): Promise<Project> {
  const response = await postJson("/api/projects", { name, key });
  expect(response.status).toBe(201);
  const project = await response.json<Project>();
  await store.upsertProjectMapping({
    projectId: project.id,
    hostId: HOST_ID,
    t3ProjectId: `t3-${key.toLowerCase()}`,
    t3ProjectTitle: name,
  });
  return project;
}

export async function createTask(projectId: string, title: string, extra: Record<string, unknown> = {}): Promise<Task> {
  const response = await postJson("/api/tasks", { projectId, title, ...extra });
  expect(response.status).toBe(201);
  return await response.json<Task>();
}

export async function getTask(id: string): Promise<Task> {
  const response = await request(`/api/tasks/${id}`);
  expect(response.status).toBe(200);
  return await response.json<Task>();
}

export async function getQueues(includeClosed = false): Promise<QueueResponse[]> {
  const suffix = includeClosed ? "?all=true" : "";
  const response = await request(`/api/work-queues${suffix}`);
  expect(response.status).toBe(200);
  return await response.json<QueueResponse[]>();
}

export function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`Expected ${label}`);
  return value;
}

export async function runFor(taskId: string): Promise<AgentRun> {
  return required(await store.getAgentRunByTaskId(taskId), `a run for task ${taskId}`);
}

export async function saveAgentProfile(taskId: string, level: string, touches: string): Promise<void> {
  await store.saveTaskRunProfile({ taskId, level, touches: [touches], parallelSafe: true, source: "agent" });
}

interface GitReport {
  taskId: string;
  runId: string;
  threadId: string;
  /** Repeated to make a 40-character head SHA. */
  shaDigit: string;
  extra?: Record<string, unknown>;
}

/** Reports a clean worktree on `bitig/<code>` over MCP. */
export function reportGit({ taskId, runId, threadId, shaDigit, extra }: GitReport) {
  return callMcp("report_t3_git_metadata", {
    taskId,
    runId,
    threadId,
    metadata: {
      branch: `bitig/${taskId}`,
      headSha: shaDigit.repeat(40),
      worktreePath: `/tmp/worktrees/${taskId.toLowerCase()}`,
      dirty: false,
      ...extra,
    },
  });
}

export function mergeChild(childTaskId: string, shaDigit: string) {
  return callMcp("report_child_merge", { parentTaskId: "BIT-4", childTaskId, mergedSha: shaDigit.repeat(40) });
}

export async function createTwoLaneBacklog() {
  const bitProject = await createMappedProject("Bitig", "BIT");
  const worProject = await createMappedProject("Workouse", "WOR");

  // BIT lane (3 tasks -> queue umbrella + one PR):
  // - BIT-1 and BIT-2 have disjoint touches -> Wave 1 in parallel
  // - BIT-3 depends on BIT-1 and starts pending approval -> approved from the preview, waits in Wave 2 until BIT-1 is merged
  const bit1 = await createTask(bitProject.id, "Core parser rules", { order: 1 });
  const bit2 = await createTask(bitProject.id, "MCP queue tools", { order: 2 });
  const bit3 = await createTask(bitProject.id, "Dashboard queue panel", {
    order: 3,
    dependsOn: [bit1.id],
  });
  await request(`/api/tasks/${bit3.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pendingApproval: true }),
  });

  await saveAgentProfile(bit1.id, "standard", "packages/core/src/**");
  await saveAgentProfile(bit2.id, "cheap", "packages/mcp-tools/src/**");
  await saveAgentProfile(bit3.id, "standard", "apps/web/src/**");

  // WOR lane (1 task -> single-task lane, no umbrella, opens its own PR):
  const wor1 = await createTask(worProject.id, "Fix billing webhook signature", { order: 1 });
  await saveAgentProfile(wor1.id, "standard", "src/billing/**");
  return { bitProject, bit1, bit2, bit3, wor1 };
}

export const EXPECTED_LANES: unknown[] = [
  expect.objectContaining({
    projectKey: "BIT",
    needsQueueUmbrella: true,
    codes: ["BIT-1", "BIT-2", "BIT-3"],
    waves: [
      expect.objectContaining({
        number: 1,
        codes: ["BIT-1", "BIT-2"],
        skipped: [expect.objectContaining({ code: "BIT-3", reason: "dependency" })],
      }),
      expect.objectContaining({
        number: 2,
        codes: ["BIT-3"],
      }),
    ],
  }),
  expect.objectContaining({
    projectKey: "WOR",
    needsQueueUmbrella: false,
    codes: ["WOR-1"],
    waves: [expect.objectContaining({ number: 1, codes: ["WOR-1"] })],
  }),
];
