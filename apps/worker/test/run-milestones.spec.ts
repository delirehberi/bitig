import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, RunMilestoneListSchema, defaultIdGenerator, type RunMilestone } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { createApp } from "../src/index";
import { encryptT3Token } from "../src/t3/crypto";
import { runScheduledActiveRunReconciliation } from "../src/background";
import { TEST_AUTH_HEADER, TEST_MCP_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { createFakeT3Host } from "./helpers/fake-t3-host";

const BASE_URL = "https://bitig.test";
const TOKEN_LIFETIME_MS = 60 * 60_000;
const MODEL = { providerInstanceId: "claudeAgent", model: "claude-opus" } as const;
const STEPS = ["Read the code", "Add the table", "Render the group", "Verify"];

async function setup() {
  const now = Date.now();
  const hostId = `host-${defaultIdGenerator()}`;
  const host = createFakeT3Host([MODEL]);
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const storage = new D1Storage(env.DB);
  const app = createApp({ t3Fetch: host.fetch });
  const encrypted = await encryptT3Token("t3-token-milestones", TEST_T3_ENCRYPTION_KEY);
  await store.saveConnection({
    id: hostId,
    orgId: DEFAULT_ORGANISATION_ID,
    mcpUrl: `https://${hostId}.test/mcp`,
    issuer: `https://${hostId}.test`,
    clientId: "milestones",
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: "mcp:tools",
    expiresAt: now + TOKEN_LIFETIME_MS,
    now,
  });
  const project = await storage.createProject({ name: `Milestones ${defaultIdGenerator()}` });
  await store.upsertProjectMapping({
    projectId: project.id,
    hostId,
    t3ProjectId: "t3-project",
    t3ProjectTitle: "Bitig",
  });
  const task = await storage.saveTask({ projectId: project.id, title: "Record milestones" });

  const request = (path: string, init: RequestInit = {}) =>
    Promise.resolve(
      app.request(
        `${BASE_URL}${path}`,
        { ...init, headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" } },
        env,
      ),
    );

  async function tool(name: string, args: Record<string, unknown>): Promise<string> {
    const response = await app.request(
      `${BASE_URL}/mcp`,
      {
        method: "POST",
        headers: {
          Authorization: TEST_MCP_AUTH_HEADER,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      },
      env,
    );
    const text = await response.text();
    expect(text).not.toContain('"isError":true');
    return text;
  }

  async function milestones(): Promise<RunMilestone[]> {
    const response = await request(`/api/tasks/${task.id}/run-milestones`);
    expect(response.status).toBe(200);
    return RunMilestoneListSchema.parse(await response.json());
  }

  const launched = await request(`/api/tasks/${task.id}/t3-run`, {
    method: "POST",
    body: JSON.stringify({ workspaceStrategy: "worktree", ...MODEL }),
  });
  expect(launched.status).toBe(201);
  const run = await store.getAgentRunByTaskId(task.id);
  if (!run) throw new Error("Missing test run");

  return {
    task,
    run,
    request,
    tool,
    milestones,
    endRun: async () => {
      host.stop("The build broke");
      await runScheduledActiveRunReconciliation(env, { fetchFn: host.fetch });
    },
  };
}

const kinds = (list: readonly RunMilestone[]) => list.map((milestone) => milestone.detail.kind).sort();

describe("run milestones (BIT-285)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.batch(
      ["run_milestones", "agent_runs", "t3_project_mappings", "t3_connections", "provider_health"].map((table) =>
        env.DB.prepare(`DELETE FROM ${table}`),
      ),
    );
  });

  it("keeps only the milestones of a whole run: plan, step ticks, final check, latest checkpoint and summary", async () => {
    const fixture = await setup();
    const task = fixture.task.id;
    await fixture.tool("set_plan", { task, steps: STEPS });
    for (const index of STEPS.keys()) {
      await fixture.tool("set_plan_step", { task, index: index + 1, status: "doing" });
      await fixture.tool("add_comment", { taskId: task, body: "narration" });
      await fixture.tool("set_plan_step", { task, index: index + 1, status: "done" });
      await fixture.tool("save_checkpoint", {
        taskId: task,
        stepIndex: index,
        status: "IN_PROGRESS",
        stateSnapshot: {
          summary: `After step ${String(index + 1)}`,
          modifiedArtifacts: [],
          decisionsMade: [],
          nextStepInstructions: "Go on",
        },
      });
    }
    await fixture.tool("report_checks", { task, command: "make check", status: "failed", summary: "2 failed" });
    await fixture.tool("report_checks", { task, command: "make check", status: "passed", summary: "640 passed" });
    await fixture.tool("report_t3_git_metadata", {
      taskId: task,
      runId: fixture.run.id,
      metadata: { branch: "bitig/BIT-1", diffStat: { filesChanged: 4, insertions: 120, deletions: 30 } },
    });
    await fixture.endRun();

    const saved = await fixture.milestones();
    expect(kinds(saved)).toEqual([
      "checkpoint",
      "checks_result",
      "plan_set",
      "run_summary",
      "step_done",
      "step_done",
      "step_done",
      "step_done",
    ]);
    expect(saved.every((milestone) => milestone.runId === fixture.run.id && milestone.runModel === MODEL.model)).toBe(
      true,
    );
    const details = saved.map((milestone) => milestone.detail);
    expect(details).toContainEqual({
      kind: "checks_result",
      command: "make check",
      status: "passed",
      summary: "640 passed",
    });
    expect(details).toContainEqual(expect.objectContaining({ kind: "checkpoint", summary: "After step 4" }));
    expect(details).toContainEqual(
      expect.objectContaining({
        kind: "run_summary",
        state: "failed",
        diffStat: { filesChanged: 4, insertions: 120, deletions: 30 },
      }),
    );

    // The run has ended: later edits of the task are not part of it.
    await fixture.tool("set_plan_step", { task, index: 1, status: "todo" });
    await fixture.tool("set_plan_step", { task, index: 1, status: "done" });
    expect(await fixture.milestones()).toEqual(saved);
  });

  it("records a blocker the agent raises and refreshes the summary when git metadata arrives after the end", async () => {
    const fixture = await setup();
    const task = fixture.task.id;
    await fixture.tool("update_task", { id: task, needsHuman: "Need the production token" });
    await fixture.endRun();
    await fixture.tool("report_t3_git_metadata", {
      taskId: task,
      runId: fixture.run.id,
      metadata: { diffStat: { filesChanged: 1, insertions: 2, deletions: 0 } },
    });

    const saved = await fixture.milestones();
    expect(kinds(saved)).toEqual(["blocked", "run_summary"]);
    expect(saved.map((milestone) => milestone.detail)).toContainEqual(
      expect.objectContaining({ kind: "run_summary", diffStat: { filesChanged: 1, insertions: 2, deletions: 0 } }),
    );
  });

  it("answers 404 for a task the caller cannot see", async () => {
    const fixture = await setup();
    expect((await fixture.request(`/api/tasks/${defaultIdGenerator()}/run-milestones`)).status).toBe(404);
  });
});
