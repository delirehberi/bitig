import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { DEFAULT_ORGANISATION_ID, type Project, type Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { createApp } from "../../src/index";
import { encryptT3Token } from "../../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "../constants";
import { resetD1Schema } from "./d1-migrations";

export const BASE_URL = "https://bitig.test";

/** Same schema the other worker specs set up, plus the work queue tables (migration 0030). */
const ROUTER_BASE_URL = "https://router.example.test/accounts/acc/ai/run";

const ROUTER_MODEL = "@cf/test/router-model";

const ROUTER_TOKEN = "work-queue-router-token";

const PARSE_PROMPT_MARKER = "work queue items";

export const OTHER_ORG_ID = "01a10000-0000-7000-8000-000000000099";

export const CHEAP_SELECTION = { providerInstanceId: "prov-a", model: "model-cheap" };

const STANDARD_SELECTION = { providerInstanceId: "prov-a", model: "model-standard" };

export const STRONG_SELECTION = { providerInstanceId: "prov-a", model: "model-strong" };

interface RouterMock {
  profile: () => Response;
  parse: () => Response;
  profileCalls: number;
  parseCalls: number;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function profileAnswer(overrides: Record<string, unknown> = {}): Response {
  return jsonResponse({
    success: true,
    result: {
      response: {
        level: "standard",
        effort: "high",
        touches: ["packages/core/src/**"],
        parallelSafe: true,
        reason: "Scoped change in core.",
        confidence: 0.9,
        ...overrides,
      },
    },
  });
}

/** Stands in for the organisation's AI router: one endpoint serves both the parse and the profile calls. */
function createRouterFetch(mock: RouterMock): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.startsWith(ROUTER_BASE_URL)) {
      return Promise.resolve(new Response("Not Found", { status: 404 }));
    }
    const body = typeof init?.body === "string" ? init.body : "";
    if (body.includes(PARSE_PROMPT_MARKER)) {
      mock.parseCalls += 1;
      return Promise.resolve(mock.parse());
    }
    mock.profileCalls += 1;
    return Promise.resolve(mock.profile());
  };
}

interface PlanRow {
  code: string;
  classification: string;
  queueable: boolean;
  taskId?: string;
  related?: string[];
  run?: {
    level: string | null;
    model: string | null;
    effort: string | null;
    source: string;
    note?: string;
  };
}

export interface PlanBody {
  parse: {
    items: { code: string }[];
    unknownKeys: { key: string; suggestions: string[] }[];
    warnings: string[];
    fallback: string;
  };
  rows: PlanRow[];
  lanes: {
    projectKey: string;
    needsQueueUmbrella: boolean;
    codes: string[];
    waves: { number: number; codes: string[] }[];
  }[];
  routing: { enabled: boolean; attempted: number; failed: number };
}

export interface QueueBody {
  id: string;
  state: string;
  prompt: string;
  createdBy: string;
  entries: {
    id: string;
    taskId: string;
    taskCode?: string;
    position: number;
    lane: string;
    state: string;
    umbrellaTaskId: string | null;
    resolvedSelection: { providerInstanceId: string; model: string } | null;
  }[];
}

export interface ConfirmBody {
  queue: QueueBody;
  umbrellas: { projectId: string; taskId: string; code?: string; title: string; children: string[] }[];
  approved: string[];
  plan: PlanBody;
}

export let app: ReturnType<typeof createApp>;

export let router: RouterMock;

export let store: T3D1Store;

export const setUp = async () => {
  await resetD1Schema(env.DB);
  router = {
    profile: () => profileAnswer(),
    parse: () => jsonResponse({ success: true, result: { response: JSON.stringify({ codes: [], ranges: [] }) } }),
    profileCalls: 0,
    parseCalls: 0,
  };
  app = createApp({ t3Fetch: createRouterFetch(router) });
  store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
};

export function request(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Authorization")) headers.set("Authorization", TEST_AUTH_HEADER);
  return Promise.resolve(app.request(`${BASE_URL}${path}`, { ...init, headers }, env));
}

export function post(path: string, body?: unknown): Promise<Response> {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export async function createProject(
  name: string,
  key: string,
  options: { connected?: boolean } = {},
): Promise<Project> {
  const response = await post("/api/projects", { name, key });
  expect(response.status).toBe(201);
  const project = await response.json<Project>();
  if (options.connected !== false) {
    await store.upsertProjectMapping({
      projectId: project.id,
      hostId: null,
      t3ProjectId: `t3-${key.toLowerCase()}`,
      t3ProjectTitle: name,
    });
  }
  return project;
}

export async function createTask(projectId: string, title: string, extra: Record<string, unknown> = {}): Promise<Task> {
  const response = await post("/api/tasks", { projectId, title, ...extra });
  expect(response.status).toBe(201);
  return await response.json<Task>();
}

export async function getTask(id: string): Promise<Task> {
  return await (await request(`/api/tasks/${id}`)).json<Task>();
}

export async function mapLevelModels(): Promise<void> {
  await store.setRunLevelModel({ levelKey: "cheap", hostId: null, selection: CHEAP_SELECTION });
  await store.setRunLevelModel({ levelKey: "standard", hostId: null, selection: STANDARD_SELECTION });
  await store.setRunLevelModel({ levelKey: "strong", hostId: null, selection: STRONG_SELECTION });
}

export async function enableRouter(): Promise<void> {
  const encrypted = await encryptT3Token(ROUTER_TOKEN, TEST_T3_ENCRYPTION_KEY);
  await store.saveAiRouterSettings({
    baseUrl: ROUTER_BASE_URL,
    model: ROUTER_MODEL,
    apiStyle: "cloudflare-run",
    encryptedApiToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    tokenLast4: ROUTER_TOKEN.slice(-4),
    enabled: true,
  });
}

export function rowOf(rows: readonly PlanRow[], code: string): PlanRow {
  const row = rows.find((candidate) => candidate.code === code);
  if (!row) throw new Error(`Expected a plan row for ${code}`);
  return row;
}

export async function listQueues(query = ""): Promise<QueueBody[]> {
  const response = await request(`/api/work-queues${query}`);
  expect(response.status).toBe(200);
  return await response.json<QueueBody[]>();
}
