import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { Project } from "@bitig/core";
import { defaultIdGenerator } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import handoffMigration from "../../../../../packages/storage-d1/migrations/0044_task_handoffs.sql?raw";
import runEmailPreferenceMigration from "../../../../../packages/storage-d1/migrations/0056_special_wildside.sql?raw";
import runEmailQueueMigration from "../../../../../packages/storage-d1/migrations/0057_fine_matthew_murdock.sql?raw";
import runEmailClaimMigration from "../../../../../packages/storage-d1/migrations/0058_legal_colossus.sql?raw";
import { createApp } from "../../../src/index";
import { FakeMailer } from "../../../src/mailer";
import { TEST_AUTH_HEADER, TEST_BOOTSTRAP_EMAIL } from "../../constants";
import { BASE_URL, T3_MCP_URL } from "./constants";
import { BASE_STATEMENTS } from "./ddl-base";
import { RUN_STATEMENTS } from "./ddl-runs";
import { createMockT3Fetch } from "./mock-server";
import type { MockT3ServerState } from "./mock-state";

const STATEMENTS = [...BASE_STATEMENTS, ...RUN_STATEMENTS];

export type T3Request = (path: string, init?: RequestInit) => Promise<Response>;

let t3TestIpCounter = 0;
function uniqueTestIp(): string {
  t3TestIpCounter += 1;
  return `10.0.${String(Math.floor(t3TestIpCounter / 254))}.${String((t3TestIpCounter % 254) + 1)}`;
}

/** Client IP of the current test, so rate limits never leak between tests. */
let currentClientIp = "10.0.0.1";

export function getTestClientIp(): string {
  return currentClientIp;
}

async function tableHasColumn(table: string, column: string): Promise<boolean> {
  const { results } = await env.DB.prepare(`PRAGMA table_info(\`${table}\`)`).all<{ name: string }>();
  return results.some((row) => row.name === column);
}

/** Recreates the shared D1 schema and picks a fresh client IP for the test. */
export async function resetT3Database(): Promise<void> {
  currentClientIp = uniqueTestIp();
  await env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
  await env.DB.prepare("DROP TABLE IF EXISTS task_handoffs").run();
  await env.DB.prepare(handoffMigration).run();
  const usersExists = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'",
  ).first<{ name: string }>();
  if (usersExists && !(await tableHasColumn("users", "run_notification_email_enabled"))) {
    await env.DB.prepare(runEmailPreferenceMigration).run();
  }
  await env.DB.prepare("DROP TABLE IF EXISTS run_notification_emails").run();
  if (usersExists) {
    for (const statement of runEmailQueueMigration.split("--> statement-breakpoint")) {
      const sql = statement.trim();
      if (sql.length > 0) await env.DB.prepare(sql).run();
    }
    await env.DB.prepare(runEmailClaimMigration).run();
  }
}

export function createMockState(overrides: Partial<MockT3ServerState> = {}): MockT3ServerState {
  return {
    expiresInSeconds: 30 * 24 * 60 * 60,
    failMcpConnection: false,
    threadStatus: "running",
    pendingRequestCount: 0,
    pendingRequestIds: [],
    pendingQuestions: [],
    recentRunStatus: "running",
    activeRunId: null,
    threadModelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7" },
    threadList: [],
    toolCalls: [],
    ...overrides,
  };
}

export interface T3TestContext {
  mockState: MockT3ServerState;
  app: ReturnType<typeof createApp>;
  request: T3Request;
  mailer: FakeMailer;
  /** Session cookie for an existing user (default: bootstrap admin in the default org). */
  signIn: (email?: string) => Promise<string>;
  connectT3Host: () => Promise<void>;
  createMappedBitigProject: () => Promise<Project>;
  setupProjectSettlement: () => Promise<{ project: Project; store: T3D1Store }>;
}

/** Fresh database, fake T3 host and app for one test (replaces the old shared `beforeEach`). */
export async function createT3TestContext(): Promise<T3TestContext> {
  await resetT3Database();
  const mockState = createMockState();
  const mailer = new FakeMailer();
  const app = createApp({ t3Fetch: createMockT3Fetch(mockState), mailer });

  function request(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization") && !headers.has("Cookie")) {
      headers.set("Authorization", TEST_AUTH_HEADER);
    }
    if (!headers.has("cf-connecting-ip")) {
      headers.set("cf-connecting-ip", getTestClientIp());
    }
    return Promise.resolve(app.request(`${BASE_URL}${path}`, { ...init, headers }, env));
  }

  async function signIn(email: string = TEST_BOOTSTRAP_EMAIL): Promise<string> {
    const authHeaders = {
      "Content-Type": "application/json",
      Origin: BASE_URL,
      "X-Bitig-Request": "true",
    };
    const codeRes = await request("/api/auth/code", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ email }),
    });
    expect(codeRes.status).toBe(200);
    const code = mailer.extractLastCode(email);
    if (!code) throw new Error("test sign-in did not receive an email verification code");
    const verified = await request("/api/auth/verify", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ email, code }),
    });
    expect(verified.status).toBe(200);
    return verified.headers.get("set-cookie")?.split(";")[0] ?? "";
  }

  async function connectT3Host(): Promise<void> {
    const startRes = await request("/api/t3/oauth/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mcpUrl: T3_MCP_URL }),
    });
    expect(startRes.status).toBe(200);
    const { state } = await startRes.json<{ authorizationUrl: string; state: string }>();

    // Top-level OAuth redirect from T3 does NOT carry Bitig auth headers or session cookies
    const callbackRes = await app.request(
      `${BASE_URL}/api/t3/oauth/callback?code=auth-code-xyz&state=${encodeURIComponent(state)}`,
      { method: "GET" },
      env,
    );
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get("location")).toBe(`${BASE_URL}/settings?t3=connected&t3_action=new&t3_kind=user`);
  }

  async function createMappedBitigProject(): Promise<Project> {
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });
    return project;
  }

  async function setupProjectSettlement(): Promise<{ project: Project; store: T3D1Store }> {
    await connectT3Host();
    const response = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Settlement", key: "SET" }),
    });
    const project = await response.json<Project>();
    const store = new T3D1Store(env.DB);
    const now = Date.now();
    await store.saveProjectThread({
      id: defaultIdGenerator(),
      projectId: project.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "settle-thread",
      title: "Settle me",
      state: "finished",
      workspaceStrategy: "root",
      startedAt: now,
      updatedAt: now,
    });
    return { project, store };
  }

  return { mockState, app, request, mailer, signIn, connectT3Host, createMappedBitigProject, setupProjectSettlement };
}
