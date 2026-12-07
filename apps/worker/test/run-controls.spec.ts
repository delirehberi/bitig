import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  AgentRunSchema,
  DEFAULT_ORGANISATION_ID,
  RunMilestoneListSchema,
  RunMilestoneSchema,
  defaultIdGenerator,
  type RunMilestone,
} from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { z } from "zod";
import { createApp } from "../src/index";
import { encryptT3Token } from "../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { createFakeT3Host } from "./helpers/fake-t3-host";

const BASE_URL = "https://bitig.test";
const TOKEN_LIFETIME_MS = 60 * 60_000;
const MODEL = { providerInstanceId: "claudeAgent", model: "claude-opus" } as const;
const ControlResponseSchema = z.object({ run: AgentRunSchema, milestone: RunMilestoneSchema });

async function setup() {
  const now = Date.now();
  const hostId = `host-${defaultIdGenerator()}`;
  const host = createFakeT3Host([MODEL]);
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const storage = new D1Storage(env.DB);
  const app = createApp({ t3Fetch: host.fetch });
  const encrypted = await encryptT3Token("t3-token-controls", TEST_T3_ENCRYPTION_KEY);
  await store.saveConnection({
    id: hostId,
    orgId: DEFAULT_ORGANISATION_ID,
    mcpUrl: `https://${hostId}.test/mcp`,
    issuer: `https://${hostId}.test`,
    clientId: "controls",
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: "mcp:tools",
    expiresAt: now + TOKEN_LIFETIME_MS,
    now,
  });
  const project = await storage.createProject({ name: `Controls ${defaultIdGenerator()}` });
  await store.upsertProjectMapping({
    projectId: project.id,
    hostId,
    t3ProjectId: "t3-project",
    t3ProjectTitle: "Bitig",
  });
  const task = await storage.saveTask({ projectId: project.id, title: "Control a live run" });

  const request = (
    path: string,
    init: RequestInit = {},
    headers: Record<string, string> = { Authorization: TEST_AUTH_HEADER },
  ) =>
    Promise.resolve(
      app.request(`${BASE_URL}${path}`, { ...init, headers: { ...headers, "Content-Type": "application/json" } }, env),
    );

  const launched = await request(`/api/tasks/${task.id}/t3-run`, {
    method: "POST",
    body: JSON.stringify({ workspaceStrategy: "worktree", ...MODEL }),
  });
  expect(launched.status).toBe(201);
  const run = await store.getAgentRunByTaskId(task.id);
  if (!run) throw new Error("Missing test run");

  const control = (body: Record<string, unknown>, headers?: Record<string, string>) =>
    request(
      `/api/tasks/${task.id}/t3-run/control`,
      { method: "POST", body: JSON.stringify({ runId: run.id, requestId: defaultIdGenerator(), ...body }) },
      headers,
    );

  async function milestones(): Promise<RunMilestone[]> {
    const response = await request(`/api/tasks/${task.id}/run-milestones`);
    expect(response.status).toBe(200);
    return RunMilestoneListSchema.parse(await response.json());
  }

  return { host, store, storage, task, run, request, control, milestones };
}

describe("run controls (BIT-287)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.batch(
      ["run_milestones", "agent_runs", "t3_project_mappings", "t3_connections", "provider_health"].map((table) =>
        env.DB.prepare(`DELETE FROM ${table}`),
      ),
    );
  });

  it("steers the live thread with the person's text and records one steered milestone", async () => {
    const fixture = await setup();
    const requestId = defaultIdGenerator();
    const body = { action: "steer", text: "Skip item 6", requestId };

    const first = await fixture.control(body);
    expect(first.status).toBe(200);
    const parsed = ControlResponseSchema.parse(await first.json());
    expect(parsed.milestone.detail).toEqual({ kind: "steered", requestId, actor: "Admin", text: "Skip item 6" });
    expect(fixture.host.sentMessages().at(-1)).toBe("Skip item 6");

    // A retried request with the same ID is answered from the saved milestone, not sent twice.
    const sentBefore = fixture.host.sentMessages().length;
    expect((await fixture.control(body)).status).toBe(200);
    expect(fixture.host.sentMessages()).toHaveLength(sentBefore);
    expect((await fixture.milestones()).filter((milestone) => milestone.detail.kind === "steered")).toHaveLength(1);

    // Reusing the ID for different text is a conflict.
    expect((await fixture.control({ ...body, text: "Something else" })).status).toBe(409);
  });

  it("pauses after the current step, refuses steering while paused, and resumes the run", async () => {
    const fixture = await setup();
    const paused = await fixture.control({ action: "pause" });
    expect(paused.status).toBe(200);
    expect(ControlResponseSchema.parse(await paused.json()).run.pauseRequested).toBe(true);
    expect(fixture.host.sentMessages().at(-1)).toContain("Stop after your current step");

    expect((await fixture.control({ action: "pause" })).status).toBe(409);
    expect((await fixture.control({ action: "steer", text: "keep going" })).status).toBe(409);
    // Resume needs the turn to have ended first.
    expect((await fixture.control({ action: "resume" })).status).toBe(409);

    await fixture.store.updateAgentRunState(fixture.task.id, { state: "finished", now: Date.now() });
    const resumed = await fixture.control({ action: "resume" });
    expect(resumed.status).toBe(200);
    const run = ControlResponseSchema.parse(await resumed.json()).run;
    expect(run.state).toBe("working");
    expect(run.pauseRequested).toBeUndefined();
    expect(fixture.host.sentMessages().at(-1)).toContain("Resume task");

    const kinds = (await fixture.milestones()).map((milestone) => milestone.detail.kind).sort();
    expect(kinds).toEqual(["pause_requested", "resumed"]);
  });

  it("stops a live run, interrupts its thread, saves a final checkpoint and records who stopped it", async () => {
    const fixture = await setup();
    // The signed-in person is named, even when a caller also sends an actor header.
    const stopped = await fixture.control(
      { action: "stop" },
      { Authorization: TEST_AUTH_HEADER, "X-Bitig-Actor": "Someone else" },
    );
    expect(stopped.status).toBe(200);
    expect(ControlResponseSchema.parse(await stopped.json()).run.state).toBe("stopped");
    expect(fixture.host.interruptedThreads()).toEqual([fixture.run.threadId]);

    const checkpoints = await fixture.storage.getCheckpoints(fixture.task.id);
    expect(checkpoints.at(-1)?.stateSnapshot.summary).toContain("Run stopped by Admin");
    const stops = (await fixture.milestones()).filter((milestone) => milestone.detail.kind === "stopped");
    expect(stops.map((milestone) => milestone.detail)).toEqual([expect.objectContaining({ actor: "Admin" })]);

    // A stopped run takes no more controls.
    expect((await fixture.control({ action: "stop" })).status).toBe(409);
  });

  it("records a stopped milestone when the run is stopped through the existing stop route", async () => {
    const fixture = await setup();
    const response = await fixture.request(`/api/tasks/${fixture.task.id}/t3-run/stop`, { method: "POST" });
    expect(response.status).toBe(200);
    expect((await fixture.milestones()).map((milestone) => milestone.detail.kind)).toContain("stopped");
  });

  it("leaves no milestone or pause flag when the T3 host fails", async () => {
    const fixture = await setup();
    fixture.host.failTool("t3_thread_send");
    expect((await fixture.control({ action: "pause" })).status).toBe(502);
    expect((await fixture.store.getAgentRunByTaskId(fixture.task.id))?.pauseRequested).toBeUndefined();
    expect(await fixture.milestones()).toEqual([]);
  });

  it("rejects a control for an older run, invalid bodies, unknown tasks and unauthenticated callers", async () => {
    const fixture = await setup();
    expect((await fixture.control({ action: "steer", text: "hi", runId: defaultIdGenerator() })).status).toBe(409);
    expect((await fixture.control({ action: "steer", text: "   " })).status).toBe(400);
    expect((await fixture.control({ action: "explode" })).status).toBe(400);
    const unknown = await fixture.request(`/api/tasks/${defaultIdGenerator()}/t3-run/control`, {
      method: "POST",
      body: JSON.stringify({ action: "stop", runId: fixture.run.id, requestId: defaultIdGenerator() }),
    });
    expect(unknown.status).toBe(404);
    expect((await fixture.control({ action: "stop" }, {})).status).toBe(401);
    expect(fixture.host.interruptedThreads()).toEqual([]);
  });
});
