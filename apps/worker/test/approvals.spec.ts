import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  AgentRunSchema,
  DEFAULT_ORGANISATION_ID,
  RunMilestoneListSchema,
  RunMilestoneSchema,
  TaskApprovalGatesSchema,
  defaultIdGenerator,
  type RunMilestone,
} from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { z } from "zod";
import { createApp } from "../src/index";
import { encryptT3Token } from "../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_MCP_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { createFakeT3Host } from "./helpers/fake-t3-host";

const BASE_URL = "https://bitig.test";
const TOKEN_LIFETIME_MS = 60 * 60_000;
const MODEL = { providerInstanceId: "claudeAgent", model: "claude-opus" } as const;
const ControlResponseSchema = z.object({ run: AgentRunSchema, milestone: RunMilestoneSchema });
const DELETE_ACTION = "Delete apps/web/src/hooks/useStickToBottom.ts and its test";

async function setup(projectGates: Record<string, boolean> = { delete_files: true }) {
  const now = Date.now();
  const hostId = `host-${defaultIdGenerator()}`;
  const host = createFakeT3Host([MODEL]);
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const storage = new D1Storage(env.DB);
  const app = createApp({ t3Fetch: host.fetch });
  const encrypted = await encryptT3Token("t3-token-approvals", TEST_T3_ENCRYPTION_KEY);
  await store.saveConnection({
    id: hostId,
    orgId: DEFAULT_ORGANISATION_ID,
    mcpUrl: `https://${hostId}.test/mcp`,
    issuer: `https://${hostId}.test`,
    clientId: "approvals",
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: "mcp:tools",
    expiresAt: now + TOKEN_LIFETIME_MS,
    now,
  });
  const project = await storage.createProject({ name: `Approvals ${defaultIdGenerator()}` });
  await store.upsertProjectMapping({ projectId: project.id, hostId, t3ProjectId: "t3-project", t3ProjectTitle: "Bitig" });
  const task = await storage.saveTask({ projectId: project.id, title: "Tidy the hooks" });

  const request = (path: string, init: RequestInit = {}) =>
    Promise.resolve(
      app.request(`${BASE_URL}${path}`, { ...init, headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" } }, env),
    );
  const put = (path: string, gates: Record<string, boolean>) =>
    request(path, { method: "PUT", body: JSON.stringify({ gates }) });

  async function tool(name: string, args: Record<string, unknown>): Promise<string> {
    const response = await app.request(
      `${BASE_URL}/mcp`,
      {
        method: "POST",
        headers: { Authorization: TEST_MCP_AUTH_HEADER, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      },
      env,
    );
    return response.text();
  }

  /** Calls `request_approval` as the agent would and returns the approval the run now waits on. */
  async function requestApproval(): Promise<string> {
    const text = await tool("request_approval", { task: task.id, gate: "delete_files", action: DELETE_ACTION, reason: "Unused since the list was rewritten" });
    expect(text).not.toContain('"isError":true');
    const approvalId = (await store.getAgentRunByTaskId(task.id))?.awaitingApproval?.id;
    if (!approvalId) throw new Error(`No pending approval after: ${text}`);
    expect(text).toContain(approvalId);
    return approvalId;
  }

  async function milestones(): Promise<RunMilestone[]> {
    const response = await request(`/api/tasks/${task.id}/run-milestones`);
    expect(response.status).toBe(200);
    return RunMilestoneListSchema.parse(await response.json());
  }

  expect((await put(`/api/projects/${project.id}/approval-gates`, projectGates)).status).toBe(200);
  const launched = await request(`/api/tasks/${task.id}/t3-run`, {
    method: "POST",
    body: JSON.stringify({ workspaceStrategy: "worktree", ...MODEL }),
  });
  expect(launched.status).toBe(201);
  const run = await store.getAgentRunByTaskId(task.id);
  if (!run) throw new Error("Missing test run");

  const answer = (body: Record<string, unknown>) =>
    request(`/api/tasks/${task.id}/t3-run/control`, {
      method: "POST",
      body: JSON.stringify({ runId: run.id, requestId: defaultIdGenerator(), ...body }),
    });

  return { host, store, storage, project, task, run, request, put, tool, requestApproval, milestones, answer };
}

describe("approval gates (BIT-288)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.batch(
      ["run_milestones", "agent_runs", "t3_project_mappings", "t3_connections", "provider_health", "project_approval_gates", "task_approval_gates"].map(
        (table) => env.DB.prepare(`DELETE FROM ${table}`),
      ),
    );
  });

  it("puts the project's gates into the run prompt, and lets a task override them", async () => {
    const fixture = await setup({ delete_files: true, run_commands: true });
    const prompt = fixture.host.launchedPrompts().at(-1) ?? "";
    expect(prompt).toContain("## Approval Gates");
    expect(prompt).toContain("`delete_files`");
    expect(prompt).toContain("`run_commands`");

    const saved = await fixture.put(`/api/tasks/${fixture.task.id}/approval-gates`, { run_commands: false, change_plan: true });
    expect(saved.status).toBe(200);
    expect(TaskApprovalGatesSchema.parse(await saved.json()).active).toEqual(["delete_files", "change_plan"]);
    expect((await fixture.put(`/api/tasks/${fixture.task.id}/approval-gates`, { delete_everything: true })).status).toBe(400);
  });

  it("stops the run on a delete request and continues it on approval", async () => {
    const fixture = await setup();
    const approvalId = await fixture.requestApproval();

    const waiting = await fixture.store.getAgentRunByTaskId(fixture.task.id);
    expect(waiting?.awaitingApproval).toMatchObject({ id: approvalId, gate: "delete_files", action: DELETE_ACTION });
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toContain(DELETE_ACTION);
    const [blocked] = await fixture.milestones();
    expect(blocked?.detail).toMatchObject({ kind: "blocked", approval: { id: approvalId } });

    // A second request while one waits is refused: the agent must end its turn first.
    expect(await fixture.tool("request_approval", { task: fixture.task.id, action: "Delete more", reason: "Also unused" }))
      .toContain('"isError":true');

    // The agent ended its turn to wait.
    await fixture.store.updateAgentRunState(fixture.task.id, { state: "finished", now: Date.now() });
    const approved = await fixture.answer({ action: "approve", approvalId });
    expect(approved.status).toBe(200);
    const result = ControlResponseSchema.parse(await approved.json());
    expect(result.run.state).toBe("working");
    expect(result.run.awaitingApproval).toBeUndefined();
    expect(result.milestone.id).toBe(blocked?.id);
    expect(result.milestone.detail).toMatchObject({ approval: { decision: { outcome: "approved", actor: "Admin" } } });
    expect(fixture.host.sentMessages().at(-1)).toContain(`Approved by Admin: ${DELETE_ACTION}`);
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toBeUndefined();

    // A retried click answers from the saved decision; the opposite answer is a conflict.
    const sent = fixture.host.sentMessages().length;
    expect((await fixture.answer({ action: "approve", approvalId })).status).toBe(200);
    expect(fixture.host.sentMessages()).toHaveLength(sent);
    expect((await fixture.answer({ action: "reject", approvalId })).status).toBe(409);
  });

  it("tells the agent to change course on rejection, with the person's note", async () => {
    const fixture = await setup();
    const approvalId = await fixture.requestApproval();
    const rejected = await fixture.answer({ action: "reject", approvalId, note: "Keep the hook, fix its caller" });
    expect(rejected.status).toBe(200);
    const message = fixture.host.sentMessages().at(-1) ?? "";
    expect(message).toContain("Do not take this action");
    expect(message).toContain("Keep the hook, fix its caller");
    const blocked = (await fixture.milestones()).find((milestone) => milestone.detail.kind === "blocked");
    expect(blocked?.detail).toMatchObject({
      approval: { decision: { outcome: "rejected", actor: "Admin", note: "Keep the hook, fix its caller" } },
    });
  });

  it("keeps the approval pending when the answer cannot reach the thread", async () => {
    const fixture = await setup();
    const approvalId = await fixture.requestApproval();
    fixture.host.failTool("t3_thread_send");
    expect((await fixture.answer({ action: "approve", approvalId })).status).toBe(502);
    expect((await fixture.store.getAgentRunByTaskId(fixture.task.id))?.awaitingApproval?.id).toBe(approvalId);
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toContain(DELETE_ACTION);
  });

  it("refuses an answer to an unknown approval and a request without a run", async () => {
    const fixture = await setup();
    expect((await fixture.answer({ action: "approve", approvalId: defaultIdGenerator() })).status).toBe(409);
    const idle = await fixture.storage.saveTask({ projectId: fixture.project.id, title: "No run" });
    expect(await fixture.tool("request_approval", { task: idle.id, action: "Delete x", reason: "y" })).toContain("no T3 run in progress");
  });
});
