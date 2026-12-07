import { env } from "cloudflare:workers";
import { DEFAULT_ORGANISATION_ID, ROLE_TEMPLATE_SEEDS, defaultIdGenerator, type HandoffPacket } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { createApp } from "../../src/index";
import { mintMcpRunToken } from "../../src/mcp-run-token";
import { encryptT3Token } from "../../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_MCP_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "../constants";
import { createFakeT3Host } from "./fake-t3-host";

export const HANDOFF_PACKET: HandoffPacket = {
  status: "needs_review",
  summary: "Implemented the login validation",
  artifacts: { branch: "bitig/BIT-235", pr: null, files: ["src/login.ts"] },
  open_questions: ["Should expired links be retried?"],
  suggested_next_role: "code-reviewer",
  context_for_next: "Check the login authorization boundary",
  learnings: [
    { kind: "security", title: "Organisation scope", body: "Scope login queries", anchors: ["src/login.ts"] },
  ],
};
function requireRole(slug: string) {
  const role = ROLE_TEMPLATE_SEEDS.find((seed) => seed.slug === slug);
  if (!role) throw new Error(`Missing handoff role ${slug}`);
  return role;
}
export const DEVELOPER = requireRole("junior-web-developer");
export const REVIEWER = requireRole("code-reviewer");

export async function handoffFixture() {
  const storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID });
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const host = createFakeT3Host([{ providerInstanceId: "codex", model: "gpt-test" }]);
  const app = createApp({ t3Fetch: host.fetch });
  const project = await storage.createProject({ name: "Handoff chain" });
  const task = await storage.saveTask({ projectId: project.id, title: "Validate login", roleId: DEVELOPER.id });
  await env.DB.prepare("UPDATE tasks SET pending_approval = 0 WHERE id = ?").bind(task.id).run();
  const run = await store.saveAgentRun({
    id: defaultIdGenerator(),
    taskId: task.id,
    t3ProjectId: "handoff-project",
    threadId: "developer-thread",
    state: "working",
    roleId: DEVELOPER.id,
    startedAt: Date.now(),
    updatedAt: Date.now(),
  });
  const token = await mintMcpRunToken({ runId: run.id, orgId: DEFAULT_ORGANISATION_ID }, TEST_T3_ENCRYPTION_KEY);
  const request = (path: string, init: RequestInit = {}) => {
    const headers = new Headers({ Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" });
    new Headers(init.headers).forEach((value, key) => {
      headers.set(key, value);
    });
    return app.request(`https://bitig.test${path}`, { ...init, headers }, env);
  };
  const callTool = async (args: Record<string, unknown>, authorization = `Bearer ${token}`) => {
    const response = await request("/mcp", {
      method: "POST",
      headers: {
        Authorization: authorization,
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "handoff_task", arguments: args },
      }),
    });
    return response.text();
  };
  return {
    storage,
    store,
    host,
    task,
    run,
    request,
    callTool,
    deps: { storage, store, encryptionKey: TEST_T3_ENCRYPTION_KEY },
    orgAuthorization: TEST_MCP_AUTH_HEADER,
  };
}

export async function connectHandoffHost(store: T3D1Store, projectId: string) {
  const encrypted = await encryptT3Token("handoff-host-token", TEST_T3_ENCRYPTION_KEY);
  const hostId = defaultIdGenerator();
  await store.saveConnection({
    id: hostId,
    orgId: DEFAULT_ORGANISATION_ID,
    mcpUrl: "https://handoff.test/mcp",
    issuer: "https://handoff.test",
    clientId: "handoff",
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: "mcp:tools",
    expiresAt: Date.now() + 86_400_000,
    now: Date.now(),
  });
  await store.upsertProjectMapping({ projectId, hostId, t3ProjectId: "handoff-project", t3ProjectTitle: "Handoff" });
}
