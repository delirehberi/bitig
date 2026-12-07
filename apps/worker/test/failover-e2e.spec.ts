/**
 * Provider failover end to end (#BIT-302): the real Worker routes and cron pass, on the real D1
 * schema, against a fake T3 runtime. Step-level rules are covered in `failover.spec.ts`.
 */
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type AgentRun, type Task } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { runScheduledActiveRunReconciliation } from "../src/background";
import { DEGRADED_COOLDOWN_MS, TRANSIENT_RETRY_DELAY_MS, TRANSIENT_RETRY_PROMPT } from "../src/failover/continue";
import { createApp } from "../src/index";
import { encryptT3Token } from "../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { createFakeT3Host, type FakeT3Host } from "./helpers/fake-t3-host";

const BASE_URL = "http://localhost";
const START = Date.parse("2026-12-03T10:00:00.000Z");
const SECOND_MS = 1_000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const TOKEN_LIFETIME_MS = 30 * 24 * HOUR_MS;
const LEVEL = "strong";
const CLAUDE = { providerInstanceId: "claudeAgent", model: "claude-opus" } as const;
const CODEX = { providerInstanceId: "codex", model: "gpt-codex" } as const;

const CLAUDE_LIMIT_TEXT = "Claude usage limit reached. This turn is paused until the limit resets in 2h.";
const CODEX_LIMIT_TEXT = "usage_limit_exceeded";
const TRANSIENT_TEXT = "API Error: 529 overloaded";

interface Fixture {
  host: FakeT3Host;
  hostId: string;
  store: T3D1Store;
  storage: D1Storage;
  task: Task;
  launch(): Promise<Response>;
  /** One tick of the Worker cron over organisations with active runs. */
  cron(): Promise<void>;
  run(): Promise<AgentRun>;
}

async function setup(): Promise<Fixture> {
  const now = Date.now();
  const hostId = `host-${defaultIdGenerator()}`;
  const host = createFakeT3Host([CLAUDE, CODEX]);
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const storage = new D1Storage(env.DB);
  const app = createApp({ t3Fetch: host.fetch });

  const encrypted = await encryptT3Token("t3-token-failover", TEST_T3_ENCRYPTION_KEY);
  await store.saveConnection({
    id: hostId,
    orgId: DEFAULT_ORGANISATION_ID,
    mcpUrl: `https://${hostId}.test/mcp`,
    issuer: `https://${hostId}.test`,
    clientId: "failover-e2e",
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: "mcp:tools",
    expiresAt: now + TOKEN_LIFETIME_MS,
    now,
  });
  const project = await storage.createProject({ name: `Failover e2e ${defaultIdGenerator()}` });
  await store.upsertProjectMapping({
    projectId: project.id,
    hostId,
    t3ProjectId: "t3-project",
    t3ProjectTitle: "Bitig",
  });
  const task = await storage.saveTask({ projectId: project.id, title: "Keep going across providers" });
  for (const entry of [CLAUDE, CODEX]) {
    await store.providerFailover.setModelLevel({
      ...entry,
      hostId,
      levelKey: LEVEL,
      rank: 0,
      status: "confirmed",
      source: "manual",
      now,
    });
  }

  return {
    host,
    hostId,
    store,
    storage,
    task,
    launch: () =>
      Promise.resolve(
        app.request(
          `${BASE_URL}/api/tasks/${task.id}/t3-run`,
          {
            method: "POST",
            headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
            body: JSON.stringify({ workspaceStrategy: "worktree", ...CLAUDE }),
          },
          env,
        ),
      ),
    cron: () => runScheduledActiveRunReconciliation(env, { fetchFn: host.fetch }),
    run: async () => {
      const run = await store.getAgentRunByTaskId(task.id);
      if (!run) throw new Error("Missing test run");
      return run;
    },
  };
}

function advance(milliseconds: number): void {
  vi.setSystemTime(Date.now() + milliseconds);
}

describe("provider failover end to end (BIT-302)", () => {
  beforeEach(async () => {
    // Only `Date` is faked, so retry delays and reset windows can be crossed without waiting.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START);
    await applyD1Migrations(env.DB);
    await env.DB.batch(
      [
        "agent_runs",
        "t3_project_mappings",
        "t3_connections",
        "provider_health",
        "model_levels",
        "host_provider_orders",
      ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves a run that stops on a usage limit to the next provider in the same thread", async () => {
    const fixture = await setup();
    expect((await fixture.launch()).status).toBe(201);
    expect(fixture.host.launchedModels()).toEqual([CLAUDE]);

    fixture.host.stop(CLAUDE_LIMIT_TEXT);
    await fixture.cron();

    expect(await fixture.run()).toMatchObject({ state: "working", ...CODEX, failoverAttempt: 1 });
    expect(fixture.host.switchedModels()).toEqual([CODEX]);
    expect(fixture.host.sentMessages()).toEqual([expect.stringContaining("Run `git status` first")]);
    expect(fixture.host.launchedModels()).toHaveLength(1);
    expect(await fixture.store.providerFailover.listActiveProviderHealth(fixture.hostId, Date.now())).toEqual([
      expect.objectContaining({
        providerInstanceId: CLAUDE.providerInstanceId,
        status: "limited",
        untilSource: "parsed",
      }),
    ]);
  });

  it("retries the same provider once after a temporary error, then switches when it fails again", async () => {
    const fixture = await setup();
    await fixture.launch();

    fixture.host.stop(TRANSIENT_TEXT);
    await fixture.cron();
    expect(await fixture.run()).toMatchObject({ state: "limited", ...CLAUDE });
    expect(fixture.host.sentMessages()).toEqual([]);

    advance(TRANSIENT_RETRY_DELAY_MS + SECOND_MS);
    await fixture.cron();
    expect(await fixture.run()).toMatchObject({ state: "working", ...CLAUDE });
    expect(fixture.host.sentMessages()).toEqual([TRANSIENT_RETRY_PROMPT]);
    expect(fixture.host.switchedModels()).toEqual([]);

    fixture.host.stop(TRANSIENT_TEXT);
    await fixture.cron();
    expect(await fixture.run()).toMatchObject({ state: "working", ...CODEX, failoverAttempt: 1 });
    expect(fixture.host.switchedModels()).toEqual([CODEX]);
    expect(await fixture.store.providerFailover.listActiveProviderHealth(fixture.hostId, Date.now())).toEqual([
      expect.objectContaining({
        providerInstanceId: CLAUDE.providerInstanceId,
        status: "degraded",
        until: new Date(Date.now() + DEGRADED_COOLDOWN_MS).toISOString(),
      }),
    ]);
  });

  it("pauses the run as limited when every provider is out, and the cron resumes it at the nearest reset", async () => {
    const fixture = await setup();
    await fixture.launch();

    fixture.host.stop(CLAUDE_LIMIT_TEXT);
    const claudeReset = new Date(Date.now() + 2 * HOUR_MS).toISOString();
    await fixture.cron();
    fixture.host.stop(CODEX_LIMIT_TEXT);
    await fixture.cron();

    // Codex named no reset (5 hours), so Claude's reset is the nearest one.
    expect(await fixture.run()).toMatchObject({ state: "limited", resumeAt: claudeReset });
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toBeUndefined();

    advance(HOUR_MS);
    await fixture.cron();
    expect(await fixture.run()).toMatchObject({ state: "limited", resumeAt: claudeReset });
    expect(fixture.host.switchedModels()).toEqual([CODEX]);

    advance(HOUR_MS + SECOND_MS);
    await fixture.cron();
    const resumed = await fixture.run();
    expect(resumed).toMatchObject({ state: "working", ...CLAUDE, failoverAttempt: 2 });
    expect(resumed.resumeAt).toBeUndefined();
    expect(fixture.host.switchedModels()).toEqual([CODEX, CLAUDE]);
    expect(fixture.host.sentMessages()).toHaveLength(2);
  });

  it("launches on the next provider when the requested one is at its limit, and refuses when all are", async () => {
    const fixture = await setup();
    const limit = async (providerInstanceId: string): Promise<void> => {
      await fixture.store.providerFailover.recordProviderHealth({
        hostId: fixture.hostId,
        providerInstanceId,
        status: "limited",
        untilSource: "parsed",
        reason: "Usage limit",
        until: Date.now() + HOUR_MS,
        now: Date.now(),
      });
    };

    await limit(CLAUDE.providerInstanceId);
    await limit(CODEX.providerInstanceId);
    expect((await fixture.launch()).status).toBe(400);
    expect(fixture.host.launchedModels()).toEqual([]);

    await fixture.store.providerFailover.clearProviderHealth(fixture.hostId, CODEX.providerInstanceId);
    expect((await fixture.launch()).status).toBe(201);
    expect(fixture.host.launchedModels()).toEqual([CODEX]);
    expect(await fixture.run()).toMatchObject({ state: "working", ...CODEX, levelKey: LEVEL });
  });
});
