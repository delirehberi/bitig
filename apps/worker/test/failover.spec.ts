import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ORGANISATION_ID,
  ModelSwitchRefusedError,
  ValidationError,
  defaultIdGenerator,
  type AgentRun,
  type OrganisationRole,
  type T3ProviderHealthResponse,
  type T3ResumeRunResponse,
  type T3TaskRunLiveResponse,
  type Task,
} from "@bitig/core";
import {
  D1AccessTokenStore,
  D1OrganisationStore,
  D1Storage,
  D1UserStore,
  T3D1Store,
} from "@bitig/storage-d1";
import { createApp } from "../src/index";
import { sha256Hex } from "../src/auth-crypto";
import { encryptT3Token } from "../src/t3/crypto";
import {
  CONTINUATION_LEASE_MS,
  DEGRADED_COOLDOWN_MS,
  TRANSIENT_RETRY_DELAY_MS,
  TRANSIENT_RETRY_PROMPT,
  UNKNOWN_RESET_MS,
  continueAfterStop,
  continueRunOnModel,
  isFailoverRun,
  isFailoverStop,
  listRunContinueOptions,
  resumeLimitedRun,
  resumeLimitedRunNow,
  type FailoverDeps,
} from "../src/failover/continue";
import { TEST_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { createFailoverRuntime } from "./helpers/failover-runtime";

const HOST = "host-failover";
const START = Date.parse("2026-12-03T10:00:00.000Z");
const HOUR_MS = 60 * 60_000;
const AUTHOR = "bitig";

/** Default chain order is Claude, then OpenAI, then Gemini; instances of one family keep their listed order. */
const MODELS = [
  { providerInstanceId: "claudeAgent", model: "claude-opus" },
  { providerInstanceId: "claudeBackup", model: "claude-opus-backup" },
  { providerInstanceId: "codex", model: "gpt-codex", options: [{ id: "reasoningEffort", value: "high" }] },
  { providerInstanceId: "antigravity", model: "gemini-pro" },
] as const;

const USAGE_LIMIT_TEXT = "Claude usage limit reached. This turn is paused until the limit resets in 2h.";
const UNKNOWN_RESET_LIMIT_TEXT = "You've hit your usage limit.";
const TRANSIENT_TEXT = "API Error: 529 overloaded";
const NOT_FOUND_TEXT = "Requested entity was not found.";
const NEON = { providerInstanceId: "antigravity", model: "gemini-4-neon" } as const;

type Runtime = ReturnType<typeof createFailoverRuntime>;

interface Fixture {
  deps: FailoverDeps;
  runtime: Runtime;
  store: T3D1Store;
  storage: D1Storage;
  task: Task;
  advance(milliseconds: number): void;
  now(): number;
  read(): Promise<AgentRun>;
  /** Stores the run as stopped, the way a live poll does, and hands the stop to failover. */
  stop(text: string): Promise<AgentRun | undefined>;
  /** Runs the scheduled step of a `limited` run once it is due. */
  resumeWhenDue(): Promise<AgentRun>;
}

async function setup(
  models: readonly ((typeof MODELS)[number] | typeof NEON)[] = MODELS,
  launchedOn: { providerInstanceId: string; model: string } = { providerInstanceId: "claudeAgent", model: "claude-opus" },
): Promise<Fixture> {
  const storage = new D1Storage(env.DB);
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const project = await storage.createProject({ name: `Failover ${defaultIdGenerator()}` });
  const created = await storage.saveTask({ projectId: project.id, title: "Continue safely" });
  await env.DB.prepare("UPDATE tasks SET pending_approval = 0, status = 'in_progress' WHERE id = ?").bind(created.id).run();
  const task = (await storage.getTask(created.id)) ?? created;

  let clock = START;
  await store.saveAgentRun({
    id: defaultIdGenerator(),
    taskId: task.id,
    hostId: HOST,
    t3ProjectId: "t3-project",
    threadId: "thread-1",
    state: "working",
    ...launchedOn,
    modelOptions: [{ id: "effort", value: "high" }],
    modelSource: "profile_level",
    levelKey: "strong",
    workspaceStrategy: "worktree",
    startedAt: clock,
    updatedAt: clock,
  });
  for (const entry of models) {
    await store.providerFailover.setModelLevel({
      hostId: HOST,
      providerInstanceId: entry.providerInstanceId,
      model: entry.model,
      options: "options" in entry ? entry.options.map((option) => ({ ...option })) : null,
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: clock,
    });
  }

  const runtime = createFailoverRuntime();
  const deps: FailoverDeps = { store, storage, runtime, commentAuthor: AUTHOR, now: () => clock };
  const read = async (): Promise<AgentRun> => {
    const run = await store.getAgentRunByTaskId(task.id);
    if (!run) throw new Error("Missing test run");
    return run;
  };
  return {
    deps,
    runtime,
    store,
    storage,
    task,
    advance: (milliseconds) => {
      clock += milliseconds;
    },
    now: () => clock,
    read,
    stop: async (text) => {
      clock += 1_000;
      const stopped = await store.updateAgentRunState(task.id, { state: "failed", now: clock });
      if (!stopped) throw new Error("Missing test run");
      return continueAfterStop(deps, stopped, text);
    },
    resumeWhenDue: async () => {
      const run = await read();
      if (run.resumeAt) clock = Math.max(clock, Date.parse(run.resumeAt));
      return resumeLimitedRun(deps, run);
    },
  };
}

async function health(store: T3D1Store, now: number) {
  return store.providerFailover.listActiveProviderHealth(HOST, now);
}

async function comments(storage: D1Storage, taskId: string): Promise<string[]> {
  return (await storage.getComments(taskId)).map((comment) => comment.body);
}

describe("continuing a stopped run on the next provider (BIT-297)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.prepare("DELETE FROM agent_runs").run();
    await env.DB.prepare("DELETE FROM project_t3_threads").run();
    await env.DB.prepare("DELETE FROM t3_connections").run();
    await env.DB.prepare("DELETE FROM provider_health").run();
    await env.DB.prepare("DELETE FROM model_levels").run();
    await env.DB.prepare("DELETE FROM host_provider_orders").run();
  });

  it("marks a provider at its usage limit until the parsed reset and continues in place on the next provider", async () => {
    const fixture = await setup();
    const continued = await fixture.stop(USAGE_LIMIT_TEXT);
    const stoppedAt = fixture.now();

    expect(await health(fixture.store, stoppedAt)).toEqual([
      expect.objectContaining({
        providerInstanceId: "claudeAgent",
        status: "limited",
        untilSource: "parsed",
        until: new Date(stoppedAt + 2 * HOUR_MS).toISOString(),
      }),
    ]);
    // Claude's other instance comes next in the default chain and keeps the effort value it maps to.
    expect(fixture.runtime.switchModel).toHaveBeenCalledExactlyOnceWith(
      { hostId: HOST, sessionId: "thread-1" },
      { providerInstanceId: "claudeBackup", model: "claude-opus-backup" },
    );
    const message = fixture.runtime.send.mock.calls[0]?.[1];
    expect(message?.prompt).toContain("Continue where you left off");
    expect(message?.prompt).toContain("git status");
    expect(message?.prompt).toContain("claude-opus (claudeAgent) hit its usage limit");

    const run = await fixture.read();
    expect(continued).toEqual(run);
    expect(run).toMatchObject({
      state: "working",
      providerInstanceId: "claudeBackup",
      model: "claude-opus-backup",
      levelKey: "strong",
      modelSource: "profile_level",
      failoverAttempt: 1,
      providerHistory: [
        { providerInstanceId: "claudeAgent", model: "claude-opus", leftReason: "usage_limit" },
        { providerInstanceId: "claudeBackup", model: "claude-opus-backup", levelKey: "strong" },
      ],
    });
    expect(run).not.toHaveProperty("resumeAt");
    expect(run).not.toHaveProperty("transientFailures");
    expect(await comments(fixture.storage, fixture.task.id)).toEqual([
      "claude-opus (claudeAgent) hit its usage limit. Continued in place on claude-opus-backup (claudeBackup) at level strong.",
    ]);
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toBeUndefined();
  });

  it("assumes a 5 hour limit when the stop text names no reset time", async () => {
    const fixture = await setup();
    await fixture.stop(UNKNOWN_RESET_LIMIT_TEXT);
    expect(await health(fixture.store, fixture.now())).toEqual([
      expect.objectContaining({
        providerInstanceId: "claudeAgent",
        status: "limited",
        untilSource: "default",
        until: new Date(fixture.now() + UNKNOWN_RESET_MS).toISOString(),
      }),
    ]);
  });

  it("never switches back while an unvisited provider is free, then gives a provider whose window ended a new attempt", async () => {
    const fixture = await setup();
    await fixture.stop(USAGE_LIMIT_TEXT);
    // Long after Claude's limit window ended, the run still prefers providers it has not been on.
    fixture.advance(6 * HOUR_MS);
    await fixture.stop(USAGE_LIMIT_TEXT);
    await fixture.stop("usage_limit_exceeded");
    expect(fixture.runtime.switchModel.mock.calls.map(([, selection]) => selection.providerInstanceId)).toEqual([
      "claudeBackup",
      "codex",
      "antigravity",
    ]);
    // Codex keeps the run's effort under its own option name, as mapped.
    expect(fixture.runtime.switchModel.mock.calls[1]?.[1].options).toEqual([{ id: "reasoningEffort", value: "high" }]);

    // Every provider has now been visited; Claude's window ended, so it gets one new attempt.
    const result = await fixture.stop("Quota exceeded for gemini. Rate limit reached.");
    expect(result).toMatchObject({ state: "working", providerInstanceId: "claudeAgent", failoverAttempt: 4 });
    expect(fixture.runtime.switchModel).toHaveBeenCalledTimes(4);
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toBeUndefined();
    const run = await fixture.read();
    expect(run.providerHistory?.map((visit) => visit.leftReason)).toEqual([
      "usage_limit",
      "usage_limit",
      "usage_limit",
      "usage_limit",
      undefined,
    ]);
  });

  it("pauses at the nearest reset when every provider is out, then resumes on the first provider back (BIT-299)", async () => {
    const fixture = await setup();
    await fixture.stop(USAGE_LIMIT_TEXT);
    const claudeReset = fixture.now() + 2 * HOUR_MS;
    await fixture.stop(USAGE_LIMIT_TEXT);
    await fixture.stop("usage_limit_exceeded");

    const paused = await fixture.stop("Quota exceeded for gemini. Rate limit reached.");
    expect(paused).toMatchObject({
      state: "limited",
      providerInstanceId: "antigravity",
      failoverAttempt: 3,
      resumeAt: new Date(claudeReset).toISOString(),
    });
    expect(paused?.providerHistory?.at(-1)).toMatchObject({ providerInstanceId: "antigravity", leftReason: "usage_limit" });
    expect(isFailoverRun(await fixture.read())).toBe(true);
    // Paused, not handed to a person.
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toBeUndefined();
    expect((await comments(fixture.storage, fixture.task.id)).at(-1)).toBe(
      "gemini-pro (antigravity) hit its usage limit " +
        `(available again ${new Date(fixture.now() + UNKNOWN_RESET_MS).toISOString()}). No provider has a confirmed model ` +
        `at level strong or one level up right now, so the run is paused until ${new Date(claudeReset).toISOString()}. Bitig resumes it then.`,
    );

    // Not due yet: nothing is sent.
    fixture.advance(HOUR_MS);
    expect(await resumeLimitedRun(fixture.deps, await fixture.read())).toMatchObject({ state: "limited" });
    expect(fixture.runtime.switchModel).toHaveBeenCalledTimes(3);

    const resumed = await fixture.resumeWhenDue();
    expect(resumed).toMatchObject({ state: "working", providerInstanceId: "claudeAgent", failoverAttempt: 4 });
    expect(resumed).not.toHaveProperty("resumeAt");
    expect(fixture.runtime.switchModel).toHaveBeenLastCalledWith(
      { hostId: HOST, sessionId: "thread-1" },
      { providerInstanceId: "claudeAgent", model: "claude-opus" },
    );
    expect(fixture.runtime.send.mock.calls.at(-1)?.[1].prompt).toContain("gemini-pro (antigravity) hit its usage limit");
  });

  it("resumes a paused run on its own provider once it resets, and waits again while the ledger still blocks it", async () => {
    const fixture = await setup([MODELS[0]]);
    const paused = await fixture.stop(USAGE_LIMIT_TEXT);
    const reset = fixture.now() + 2 * HOUR_MS;
    expect(paused).toMatchObject({ state: "limited", providerInstanceId: "claudeAgent", resumeAt: new Date(reset).toISOString() });

    // Another task hit the limit again meanwhile: the run waits for the new reset.
    const extended = reset + HOUR_MS;
    await fixture.store.providerFailover.recordProviderHealth({
      hostId: HOST, providerInstanceId: "claudeAgent", status: "limited", untilSource: "parsed",
      reason: "limit", until: extended, now: reset - 1,
    });
    expect(await fixture.resumeWhenDue()).toMatchObject({ state: "limited", resumeAt: new Date(extended).toISOString() });
    expect(fixture.runtime.send).not.toHaveBeenCalled();

    const resumed = await fixture.resumeWhenDue();
    expect(resumed).toMatchObject({ state: "working", providerInstanceId: "claudeAgent", model: "claude-opus" });
    expect(resumed).not.toHaveProperty("failoverAttempt");
    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();
    expect(fixture.runtime.launch).not.toHaveBeenCalled();
    const message = fixture.runtime.send.mock.calls[0]?.[1];
    expect(message?.prompt).toContain("Bitig paused this run because claude-opus (claudeAgent) hit its usage limit");
    expect(message?.prompt).toContain("git status");
    expect(resumed.providerHistory?.map((visit) => visit.leftReason)).toEqual(["usage_limit", undefined]);
    expect((await comments(fixture.storage, fixture.task.id)).at(-1)).toBe(
      "claude-opus (claudeAgent) is available again. Bitig resumed the paused run on it.",
    );

    // The provider fails again: the ledger is updated and the run waits again.
    expect(await fixture.stop(UNKNOWN_RESET_LIMIT_TEXT)).toMatchObject({
      state: "limited",
      resumeAt: new Date(fixture.now() + UNKNOWN_RESET_MS).toISOString(),
    });
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toBeUndefined();
  });

  it("retries the same provider once about 30s after a temporary error, then fails over and marks it degraded", async () => {
    const fixture = await setup();
    const waiting = await fixture.stop(TRANSIENT_TEXT);
    const stoppedAt = fixture.now();
    expect(waiting).toMatchObject({
      state: "limited",
      resumeAt: new Date(stoppedAt + TRANSIENT_RETRY_DELAY_MS).toISOString(),
      providerInstanceId: "claudeAgent",
    });
    expect(isFailoverRun(await fixture.read())).toBe(true);
    expect(await health(fixture.store, stoppedAt)).toEqual([]);

    // Not due yet: nothing is sent.
    fixture.advance(TRANSIENT_RETRY_DELAY_MS - 1);
    expect(await resumeLimitedRun(fixture.deps, await fixture.read())).toMatchObject({ state: "limited" });
    expect(fixture.runtime.send).not.toHaveBeenCalled();

    const retried = await fixture.resumeWhenDue();
    expect(retried).toMatchObject({ state: "working", providerInstanceId: "claudeAgent" });
    expect(retried).not.toHaveProperty("resumeAt");
    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();
    expect(fixture.runtime.send).toHaveBeenCalledExactlyOnceWith(
      { hostId: HOST, sessionId: "thread-1" },
      expect.objectContaining({ prompt: TRANSIENT_RETRY_PROMPT }),
    );

    await fixture.stop(TRANSIENT_TEXT);
    expect(await health(fixture.store, fixture.now())).toEqual([
      expect.objectContaining({
        providerInstanceId: "claudeAgent",
        status: "degraded",
        untilSource: "default",
        until: new Date(fixture.now() + DEGRADED_COOLDOWN_MS).toISOString(),
      }),
    ]);
    expect(await fixture.read()).toMatchObject({
      state: "working",
      providerInstanceId: "claudeBackup",
      failoverAttempt: 1,
      transientFailures: 1,
    });
    expect(await comments(fixture.storage, fixture.task.id)).toEqual([
      "claude-opus (claudeAgent) stopped with a temporary provider error. Bitig retried it once on the same provider.",
      "claude-opus (claudeAgent) failed twice with a temporary provider error. Continued in place on claude-opus-backup (claudeBackup) at level strong.",
    ]);
  });

  it("treats a new checkpoint as progress, so the next temporary error is retried instead of failing over", async () => {
    const fixture = await setup();
    await fixture.stop(TRANSIENT_TEXT);
    await fixture.resumeWhenDue();
    await fixture.storage.saveCheckpoint({
      taskId: fixture.task.id,
      stepIndex: 0,
      status: "IN_PROGRESS",
      stateSnapshot: { summary: "Step done", modifiedArtifacts: [], decisionsMade: [], nextStepInstructions: "Next" },
    });

    const waiting = await fixture.stop(TRANSIENT_TEXT);
    expect(waiting).toMatchObject({ state: "limited", providerInstanceId: "claudeAgent" });
    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();
    expect(await health(fixture.store, fixture.now())).toEqual([]);
  });

  it("stops after 3 temporary-error failovers without progress and asks a person", async () => {
    const fixture = await setup();
    for (let failover = 0; failover < 3; failover += 1) {
      await fixture.stop(TRANSIENT_TEXT);
      await fixture.resumeWhenDue();
      await fixture.stop(TRANSIENT_TEXT);
    }
    expect(await fixture.read()).toMatchObject({ providerInstanceId: "antigravity", failoverAttempt: 3, transientFailures: 3 });

    await fixture.stop(TRANSIENT_TEXT);
    await fixture.resumeWhenDue();
    const result = await fixture.stop(TRANSIENT_TEXT);
    expect(result).toBeUndefined();
    expect(fixture.runtime.switchModel).toHaveBeenCalledTimes(3);
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toMatch(
      /after 3 provider switches without a new checkpoint or commit/,
    );
    expect(await fixture.read()).toMatchObject({ state: "failed", providerInstanceId: "antigravity" });
  });

  it("asks a person on a credit stop and leaves sign-in and other stops to the normal stop handling", async () => {
    const fixture = await setup();
    for (const text of ["Please run /login · API Error: 401 authentication_error", "Tests failed: 3 assertions"]) {
      expect(await fixture.stop(text)).toBeUndefined();
      expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toBeUndefined();
    }

    expect(await fixture.stop("Credit balance is too low")).toBeUndefined();
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toMatch(/Add credit/);
    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();
    expect(fixture.runtime.send).not.toHaveBeenCalled();
    expect(await health(fixture.store, fixture.now())).toEqual([]);
    const run = await fixture.read();
    expect(run).toMatchObject({ state: "failed", providerInstanceId: "claudeAgent" });
    expect(run).not.toHaveProperty("providerHistory");
  });

  it("leaves a stop alone while the task waits on a person or is no longer in progress", async () => {
    const fixture = await setup();
    await fixture.storage.updateTask(fixture.task.id, { needsHuman: "Answer the question" });
    expect(await fixture.stop(USAGE_LIMIT_TEXT)).toBeUndefined();
    await fixture.storage.updateTask(fixture.task.id, { needsHuman: null, status: "done" });
    expect(await fixture.stop(USAGE_LIMIT_TEXT)).toBeUndefined();
    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();
    expect(await health(fixture.store, fixture.now())).toEqual([]);
  });

  it.each([true, false])("continues a stop once across concurrent polls (in-place: %s)", async (inPlaceModelSwitch) => {
    const fixture = await setup();
    fixture.runtime.capabilities.inPlaceModelSwitch = inPlaceModelSwitch;
    const stopped = await fixture.store.updateAgentRunState(fixture.task.id, { state: "failed", now: fixture.now() });
    if (!stopped) throw new Error("Missing test run");
    await Promise.all([
      continueAfterStop(fixture.deps, stopped, USAGE_LIMIT_TEXT),
      continueAfterStop(fixture.deps, stopped, USAGE_LIMIT_TEXT),
    ]);
    expect(fixture.runtime.switchModel).toHaveBeenCalledTimes(inPlaceModelSwitch ? 1 : 0);
    expect(fixture.runtime.send).toHaveBeenCalledTimes(inPlaceModelSwitch ? 1 : 0);
    expect(fixture.runtime.launch).toHaveBeenCalledTimes(inPlaceModelSwitch ? 0 : 1);
    expect(await fixture.read()).toMatchObject({ state: "working", failoverAttempt: 1 });
  });

  it("relaunches from checkpoint when the stopped runtime refuses the switch", async () => {
    const fixture = await setup();
    fixture.runtime.switchModel.mockRejectedValueOnce(new ModelSwitchRefusedError("failed", "Delegated thread"));
    const result = await fixture.stop(USAGE_LIMIT_TEXT);
    expect(result).toMatchObject({ threadId: "replacement-session", state: "working" });
    expect(fixture.runtime.send).not.toHaveBeenCalled();
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toBeUndefined();
    const run = await fixture.read();
    expect(run).toMatchObject({ state: "working", providerInstanceId: "claudeBackup", failoverAttempt: 1 });
    expect(run.providerHistory?.[0]).toMatchObject({ sessionId: "thread-1", supersededBySessionId: "replacement-session" });
    expect(isFailoverRun(run)).toBe(false);
  });

  it("repeats a step whose lease expired with the same idempotency key", async () => {
    const fixture = await setup();
    const store = fixture.store;
    // The worker dies after sending, before it records the run as working.
    const crashing: FailoverDeps = {
      ...fixture.deps,
      store: {
        claimAgentRunFailover: (observed, patch, now) =>
          patch.state === "working" ? Promise.resolve(undefined) : store.claimAgentRunFailover(observed, patch, now),
        getAgentRunByTaskId: (taskId) => store.getAgentRunByTaskId(taskId),
        listRunLevels: (options) => store.listRunLevels(options),
        getProjectRunSettings: (projectId) => store.getProjectRunSettings(projectId),
        providerFailover: store.providerFailover,
      },
    };
    const stopped = await store.updateAgentRunState(fixture.task.id, { state: "failed", now: fixture.now() });
    if (!stopped) throw new Error("Missing test run");
    const leased = await continueAfterStop(crashing, stopped, USAGE_LIMIT_TEXT);
    expect(leased).toMatchObject({
      state: "limited",
      resumeAt: new Date(fixture.now() + CONTINUATION_LEASE_MS).toISOString(),
    });

    // Inside the lease nothing is repeated.
    await resumeLimitedRun(fixture.deps, await fixture.read());
    expect(fixture.runtime.send).toHaveBeenCalledTimes(1);

    const resumed = await fixture.resumeWhenDue();
    expect(resumed).toMatchObject({ state: "working", providerInstanceId: "claudeBackup" });
    expect(fixture.runtime.switchModel).toHaveBeenCalledTimes(2);
    const [first, second] = fixture.runtime.send.mock.calls.map(([, message]) => message);
    expect(second?.clientRequestId).toBe(first?.clientRequestId);
    expect(second?.prompt).toBe(first?.prompt);
  });

  it("recognises failover stops from their text", () => {
    const claude = { providerInstanceId: "claudeAgent", model: "claude-opus" };
    expect(isFailoverStop(claude, USAGE_LIMIT_TEXT, START)).toBe(true);
    expect(isFailoverStop(claude, TRANSIENT_TEXT, START)).toBe(true);
    expect(isFailoverStop(claude, "Credit balance is too low", START)).toBe(false);
    expect(isFailoverStop(claude, "Tests failed", START)).toBe(false);
    expect(isFailoverStop(claude, undefined, START)).toBe(false);
    expect(isFailoverStop({ providerInstanceId: "custom", model: "local" }, USAGE_LIMIT_TEXT, START)).toBe(false);
  });

  it("defers failover continuation and paused-run resume while the host concurrency cap is full (#BIT-300)", async () => {
    const fixture = await setup();
    await fixture.store.saveConnection({
      id: HOST,
      orgId: DEFAULT_ORGANISATION_ID,
      mcpUrl: "https://failover-host.test/mcp",
      issuer: "https://failover-host.test",
      clientId: "test",
      encryptedAccessToken: "enc",
      tokenIv: "iv",
      scope: "mcp:tools",
      expiresAt: START + 4 * HOUR_MS,
      now: START,
    });
    await env.DB.prepare("UPDATE t3_connections SET max_parallel_runs = 1 WHERE id = ?").bind(HOST).run();

    // Another task already occupies the host's single slot.
    const blocker = await fixture.storage.saveTask({ projectId: fixture.task.projectId, title: "Blocker" });
    await fixture.store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: blocker.id,
      hostId: HOST,
      t3ProjectId: "t3-project",
      threadId: "thread-blocker",
      state: "working",
      providerInstanceId: "codex",
      model: "gpt-codex",
      startedAt: START,
      updatedAt: START,
    });

    // Stopping on a usage limit records Claude limited and pauses the run as `limited` instead of
    // switching immediately over the host cap.
    const deferred = await fixture.stop(USAGE_LIMIT_TEXT);
    expect(deferred?.state).toBe("limited");
    expect(deferred?.resumeAt).toBe(new Date(fixture.now()).toISOString());
    expect(deferred?.providerHistory?.at(-1)?.leftAt).toBeDefined();
    expect(deferred?.providerHistory?.at(-1)?.leasing).toBeUndefined();
    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();
    expect(fixture.runtime.send).not.toHaveBeenCalled();

    // Attempting to resume while the blocker still holds the slot leaves the paused run untouched.
    fixture.advance(5_000);
    await resumeLimitedRun(fixture.deps, await fixture.read());
    const stillPaused = await fixture.read();
    expect(stillPaused.state).toBe("limited");
    expect(stillPaused.failoverAttempt).toBeUndefined();
    expect(stillPaused.providerHistory?.at(-1)?.leftAt).toBeDefined();
    expect(stillPaused.providerHistory?.at(-1)?.leasing).toBeUndefined();
    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();

    // Once the blocker finishes, resuming acquires the slot, moves to claudeBackup, and clears `leasing`.
    await fixture.store.updateAgentRunState(blocker.id, { state: "finished", now: fixture.now() });
    fixture.advance(1_000);
    const resumed = await resumeLimitedRun(fixture.deps, await fixture.read());
    expect(resumed).toMatchObject({
      state: "working",
      providerInstanceId: "claudeBackup",
      model: "claude-opus-backup",
      failoverAttempt: 1,
    });
    expect(resumed.resumeAt).toBeUndefined();
    expect(resumed.providerHistory?.at(-1)?.leasing).toBeUndefined();
    expect(fixture.runtime.switchModel).toHaveBeenCalledTimes(1);
    expect(fixture.runtime.send).toHaveBeenCalledTimes(1);
  });

  it("clears the continuation lease when the runtime switch throws an unexpected error (#BIT-300)", async () => {
    const fixture = await setup();
    fixture.runtime.switchModel.mockRejectedValueOnce(new Error("Host unreachable"));
    expect(await fixture.stop(USAGE_LIMIT_TEXT)).toBeUndefined();
    const run = await fixture.read();
    expect(run.state).toBe("failed");
    expect(run.resumeAt).toBeUndefined();
    expect(run.providerHistory?.every((visit) => visit.leasing === undefined)).toBe(true);
    expect((await fixture.storage.getTask(fixture.task.id))?.needsHuman).toContain("Host unreachable");
  });
});

describe("a provider that answers NOT_FOUND (BIT-336)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.prepare("DELETE FROM agent_runs").run();
    await env.DB.prepare("DELETE FROM provider_health").run();
    await env.DB.prepare("DELETE FROM model_levels").run();
    await env.DB.prepare("DELETE FROM host_provider_orders").run();
  });

  it("moves to another provider without retrying, marks the provider degraded and says why", async () => {
    const fixture = await setup([NEON, MODELS[2]], NEON);
    await fixture.stop(NOT_FOUND_TEXT);

    expect(fixture.runtime.switchModel).toHaveBeenCalledExactlyOnceWith(
      { hostId: HOST, sessionId: "thread-1" },
      expect.objectContaining({ providerInstanceId: "codex", model: "gpt-codex" }),
    );
    expect(await health(fixture.store, fixture.now())).toEqual([
      expect.objectContaining({
        providerInstanceId: "antigravity",
        status: "degraded",
        until: new Date(fixture.now() + DEGRADED_COOLDOWN_MS).toISOString(),
      }),
    ]);
    expect(await fixture.read()).toMatchObject({
      state: "working",
      providerInstanceId: "codex",
      providerHistory: [{ model: "gemini-4-neon", leftReason: "entity_not_found" }, { model: "gpt-codex" }],
    });
    expect(await comments(fixture.storage, fixture.task.id)).toEqual([
      'gemini-4-neon not found on Antigravity ("Requested entity was not found."). Continued in place on gpt-codex (codex) at level strong.',
    ]);
  });

  it("pauses instead of retrying at once when no other model is available", async () => {
    const fixture = await setup([NEON], NEON);
    await fixture.stop(NOT_FOUND_TEXT);

    expect(fixture.runtime.send).not.toHaveBeenCalled();
    expect(await fixture.read()).toMatchObject({
      state: "limited",
      resumeAt: new Date(fixture.now() + DEGRADED_COOLDOWN_MS).toISOString(),
    });
  });

  it("starts one fresh session on the same model when a resumed session fails at once", async () => {
    const fixture = await setup([NEON, MODELS[2]], NEON);
    fixture.runtime.readRun.mockResolvedValue({ state: "failed", failedOnResume: true });
    await fixture.stop(NOT_FOUND_TEXT);

    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();
    expect(fixture.runtime.launch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ selection: expect.objectContaining(NEON) as unknown, worktreePath: "/worktrees/BIT-1" }),
    );
    expect(await health(fixture.store, fixture.now())).toEqual([]);
    expect(await fixture.read()).toMatchObject({ state: "working", threadId: "replacement-session", ...NEON });

    // The fresh session failing the same way is not a stale session any more.
    await fixture.stop(NOT_FOUND_TEXT);
    expect(fixture.runtime.launch).toHaveBeenCalledTimes(1);
    expect(await fixture.read()).toMatchObject({ providerInstanceId: "codex" });
  });
});

describe("manual Resume now, Continue on, and provider health endpoints (#BIT-301)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.prepare("DELETE FROM agent_runs").run();
    await env.DB.prepare("DELETE FROM project_t3_threads").run();
    await env.DB.prepare("DELETE FROM t3_connections").run();
    await env.DB.prepare("DELETE FROM provider_health").run();
    await env.DB.prepare("DELETE FROM model_levels").run();
    await env.DB.prepare("DELETE FROM host_provider_orders").run();
  });

  it("lists confirmed models at the run's level or above with active health status", async () => {
    const fixture = await setup();
    await env.DB.prepare("UPDATE agent_runs SET level_key = 'standard' WHERE task_id = ?")
      .bind(fixture.task.id)
      .run();
    await fixture.store.providerFailover.setModelLevel({
      hostId: HOST,
      providerInstanceId: "claudeAgent",
      model: "claude-haiku",
      levelKey: "cheap",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: START,
    });
    await fixture.store.providerFailover.setModelLevel({
      hostId: HOST,
      providerInstanceId: "claudeAgent",
      model: "claude-sonnet",
      levelKey: "standard",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: START,
    });
    await fixture.store.providerFailover.setModelLevel({
      hostId: HOST,
      providerInstanceId: "codex",
      model: "gpt-codex-unconfirmed",
      levelKey: "standard",
      rank: 1,
      status: "suggested",
      source: "router",
      now: START,
    });
    await fixture.store.providerFailover.recordProviderHealth({
      hostId: HOST,
      providerInstanceId: "claudeAgent",
      status: "limited",
      untilSource: "parsed",
      reason: "Claude usage limit",
      until: START + 2 * HOUR_MS,
      now: START,
    });

    const options = await listRunContinueOptions(fixture.store, await fixture.read(), fixture.task.projectId, START);
    expect(options.map((option) => `${option.levelKey}:${option.model}`)).toEqual([
      "standard:claude-sonnet",
      "strong:claude-opus",
      "strong:claude-opus-backup",
      "strong:gpt-codex",
      "strong:gemini-pro",
    ]);
    expect(options[0]).toMatchObject({
      providerInstanceId: "claudeAgent",
      available: false,
      unavailableStatus: "limited",
    });
    expect(options[3]).toMatchObject({
      providerInstanceId: "codex",
      available: true,
    });
  });

  it("Resume now retries pickAvailableModel immediately when a paused run's provider health is cleared", async () => {
    const fixture = await setup([
      { providerInstanceId: "claudeAgent", model: "claude-opus" },
      { providerInstanceId: "codex", model: "gpt-codex", options: [{ id: "reasoningEffort", value: "high" }] },
    ]);
    await fixture.store.providerFailover.recordProviderHealth({
      hostId: HOST,
      providerInstanceId: "codex",
      status: "limited",
      untilSource: "parsed",
      reason: "Codex limit",
      until: START + 3 * HOUR_MS,
      now: START,
    });
    const paused = await fixture.stop(USAGE_LIMIT_TEXT);
    expect(paused?.state).toBe("limited");

    // While all providers remain limited, Resume now reports not resumed and keeps the run paused.
    const stillPaused = await resumeLimitedRunNow(fixture.deps, await fixture.read());
    expect(stillPaused.resumed).toBe(false);
    expect(stillPaused.run.state).toBe("limited");
    expect(stillPaused.message).toContain("No eligible provider");

    // Owner clears Codex health; Resume now switches immediately even though resumeAt is hours away.
    await fixture.store.providerFailover.clearProviderHealth(HOST, "codex");
    fixture.advance(5_000);
    const resumed = await resumeLimitedRunNow(fixture.deps, await fixture.read());
    expect(resumed.resumed).toBe(true);
    expect(resumed.run).toMatchObject({
      state: "working",
      providerInstanceId: "codex",
      model: "gpt-codex",
    });
    expect(resumed.run.resumeAt).toBeUndefined();
    expect(fixture.runtime.switchModel).toHaveBeenCalledTimes(1);
    expect(fixture.runtime.send).toHaveBeenCalledTimes(1);
  });

  it("Resume now sends a waiting same-provider transient retry immediately without waiting 30s", async () => {
    const fixture = await setup();
    const waiting = await fixture.stop(TRANSIENT_TEXT);
    expect(waiting?.state).toBe("limited");
    fixture.advance(2_000);

    const resumed = await resumeLimitedRunNow(fixture.deps, await fixture.read());
    expect(resumed.resumed).toBe(true);
    expect(resumed.run.state).toBe("working");
    expect(fixture.runtime.send).toHaveBeenCalledWith(
      { hostId: HOST, sessionId: "thread-1" },
      expect.objectContaining({ prompt: TRANSIENT_RETRY_PROMPT }),
    );
  });

  it("Continue on switches to a confirmed model at the same level or above and rejects lower or unconfirmed models", async () => {
    const fixture = await setup([
      { providerInstanceId: "claudeAgent", model: "claude-opus" },
      { providerInstanceId: "codex", model: "gpt-codex", options: [{ id: "reasoningEffort", value: "high" }] },
    ]);
    await env.DB.prepare("UPDATE agent_runs SET level_key = 'standard' WHERE task_id = ?")
      .bind(fixture.task.id)
      .run();
    await fixture.store.providerFailover.setModelLevel({
      hostId: HOST,
      providerInstanceId: "claudeAgent",
      model: "claude-haiku",
      levelKey: "cheap",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: START,
    });
    await fixture.store.providerFailover.setModelLevel({
      hostId: HOST,
      providerInstanceId: "codex",
      model: "gpt-codex-unconfirmed",
      levelKey: "standard",
      rank: 1,
      status: "suggested",
      source: "router",
      now: START,
    });
    await fixture.store.providerFailover.setModelLevel({
      hostId: HOST,
      providerInstanceId: "antigravity",
      model: "gemini-ultra",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: START,
    });
    await fixture.store.providerFailover.recordProviderHealth({
      hostId: HOST,
      providerInstanceId: "codex",
      status: "limited",
      untilSource: "parsed",
      reason: "Codex limit",
      until: START + 3 * HOUR_MS,
      now: START,
    });
    await fixture.store.providerFailover.recordProviderHealth({
      hostId: HOST,
      providerInstanceId: "antigravity",
      status: "limited",
      untilSource: "parsed",
      reason: "Gemini limit",
      until: START + 3 * HOUR_MS,
      now: START,
    });
    await fixture.stop(USAGE_LIMIT_TEXT);

    await expect(
      continueRunOnModel(fixture.deps, await fixture.read(), {
        providerInstanceId: "claudeAgent",
        model: "claude-haiku",
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      continueRunOnModel(fixture.deps, await fixture.read(), {
        providerInstanceId: "codex",
        model: "gpt-codex-unconfirmed",
      }),
    ).rejects.toThrow(ValidationError);

    fixture.advance(5_000);
    const continued = await continueRunOnModel(fixture.deps, await fixture.read(), {
      providerInstanceId: "antigravity",
      model: "gemini-ultra",
    });
    expect(continued).toMatchObject({
      state: "working",
      providerInstanceId: "antigravity",
      model: "gemini-ultra",
      levelKey: "strong",
    });
    expect(continued.providerHistory).toHaveLength(2);
    expect(continued.providerHistory?.[1]).toMatchObject({
      providerInstanceId: "antigravity",
      model: "gemini-ultra",
      levelKey: "strong",
    });
    expect((await comments(fixture.storage, fixture.task.id)).at(-1)).toContain(
      "Continued on gemini-ultra (antigravity) at level strong.",
    );
  });

  it("exposes provider health list to members, restricts Clear to owners, and serves resume/continue routes", async () => {
    const storage = new D1Storage(env.DB);
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();
    const encrypted = await encryptT3Token("t3-token-301", TEST_T3_ENCRYPTION_KEY);
    const host = await store.saveConnection({
      id: "host-route-301",
      orgId: DEFAULT_ORGANISATION_ID,
      label: "Primary Mac",
      mcpUrl: "https://t3.example.test/mcp",
      issuer: "https://t3.example.test",
      clientId: "client-301",
      encryptedAccessToken: encrypted.ciphertext,
      tokenIv: encrypted.iv,
      scope: "mcp:tools",
      expiresAt: now + 24 * HOUR_MS,
      now,
    });

    const project = await storage.createProject({ name: `Failover Routes ${defaultIdGenerator()}` });
    const created = await storage.saveTask({ projectId: project.id, title: "Route failover test" });
    await env.DB.prepare("UPDATE tasks SET pending_approval = 0, status = 'in_progress' WHERE id = ?")
      .bind(created.id)
      .run();

    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: created.id,
      hostId: host.id,
      t3ProjectId: "t3-proj-1",
      threadId: "thread-route-1",
      state: "limited",
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      levelKey: "strong",
      workspaceStrategy: "worktree",
      startedAt: now - 60_000,
      updatedAt: now - 5_000,
    });
    await env.DB.prepare("UPDATE agent_runs SET resume_at = ?, provider_history = ? WHERE task_id = ?")
      .bind(
        now + 2 * HOUR_MS,
        JSON.stringify([
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus",
            levelKey: "strong",
            startedAt: new Date(now - 60_000).toISOString(),
            leftAt: new Date(now - 5_000).toISOString(),
            leftReason: "usage_limit",
          },
        ]),
        created.id,
      )
      .run();
    await store.providerFailover.setModelLevel({
      hostId: host.id,
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now,
    });
    await store.providerFailover.setModelLevel({
      hostId: host.id,
      providerInstanceId: "codex",
      model: "gpt-codex",
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now,
    });
    await store.providerFailover.recordProviderHealth({
      hostId: host.id,
      providerInstanceId: "claudeAgent",
      status: "limited",
      untilSource: "parsed",
      reason: "Claude usage limit",
      until: now + 2 * HOUR_MS,
      now,
    });
    await store.providerFailover.recordProviderHealth({
      hostId: host.id,
      providerInstanceId: "codex",
      status: "degraded",
      untilSource: "default",
      reason: "Temporary 503 error",
      until: now + 15 * 60_000,
      now,
    });

    async function memberAuthHeader(role: OrganisationRole): Promise<string> {
      const user = await new D1UserStore(env.DB).create({
        email: `${role}-${defaultIdGenerator()}@bitig.test`,
        username: `${role}${String(Date.now())}${String(Math.floor(Math.random() * 1000))}`,
        displayName: `Org ${role}`,
      });
      await new D1OrganisationStore(env.DB).addMember(DEFAULT_ORGANISATION_ID, user.id, role);
      const rawToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
      await new D1AccessTokenStore(env.DB).create({
        userId: user.id,
        orgId: DEFAULT_ORGANISATION_ID,
        name: `${role} token`,
        tokenHash: await sha256Hex(rawToken),
        prefix: rawToken.slice(0, 8),
      });
      return `Bearer ${rawToken}`;
    }

    const mcpToolCalls: string[] = [];
    const mockT3Fetch: typeof fetch = (_input, init) => {
      const rawBody = typeof init?.body === "string" ? init.body : "{}";
      const parsed = JSON.parse(rawBody) as {
        id?: string | number;
        method?: string;
        params?: { name?: string };
      };
      if (parsed.method === "initialize") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: parsed.id,
              result: {
                protocolVersion: "2025-03-26",
                capabilities: {},
                serverInfo: { name: "t3-mock", version: "1.0.0" },
              },
            }),
            { headers: { "Content-Type": "application/json", "Mcp-Session-Id": "sess-301" } },
          ),
        );
      }
      if (parsed.method === "notifications/initialized") {
        return Promise.resolve(new Response(null, { status: 202 }));
      }
      const toolName = parsed.params?.name ?? "";
      mcpToolCalls.push(toolName);
      let payload: Record<string, unknown> = { ok: true };
      if (toolName === "t3_thread_read") {
        payload = {
          thread: { id: "thread-route-1", status: "failed", modelSelection: { instanceId: "claudeAgent", model: "claude-opus" } },
          recentRuns: [{ id: "r1", status: "failed" }],
          pendingRequestIds: [],
        };
      } else if (toolName === "orchestrator_capabilities") {
        payload = { providers: [] };
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      );
    };

    const app = createApp({ t3Fetch: mockT3Fetch });
    const req = (path: string, init?: RequestInit, auth = TEST_AUTH_HEADER): Promise<Response> => {
      const headers = new Headers(init?.headers);
      headers.set("Authorization", auth);
      return Promise.resolve(app.request(`https://bitig.test${path}`, { ...init, headers }, env));
    };

    const editorAuth = await memberAuthHeader("editor");
    const viewerAuth = await memberAuthHeader("viewer");

    // Members can read provider health, but only owners can clear it.
    const healthRes = await req("/api/t3/provider-health", undefined, viewerAuth);
    expect(healthRes.status).toBe(200);
    const healthBody = await healthRes.json<T3ProviderHealthResponse>();
    expect(healthBody.entries).toHaveLength(2);

    expect(
      (await req(`/api/t3/hosts/${host.id}/provider-health/codex`, { method: "DELETE" }, editorAuth)).status,
    ).toBe(403);
    expect(
      (await req(`/api/t3/hosts/${host.id}/provider-health/codex`, { method: "DELETE" }, viewerAuth)).status,
    ).toBe(403);

    // Live run status includes continueOptions for paused runs.
    const liveRes = await req(`/api/tasks/${created.id}/t3-run`);
    expect(liveRes.status).toBe(200);
    const liveBody = await liveRes.json<T3TaskRunLiveResponse>();
    expect(liveBody.continueOptions?.map((opt) => opt.model)).toEqual(["claude-opus", "gpt-codex"]);
    expect(liveBody.continueOptions?.every((opt) => !opt.available)).toBe(true);

    // Resume now fails cleanly while both providers are limited/degraded.
    const resumeBlocked = await req(`/api/tasks/${created.id}/t3-run/resume`, { method: "POST" });
    expect(resumeBlocked.status).toBe(200);
    const resumeBlockedBody = await resumeBlocked.json<T3ResumeRunResponse>();
    expect(resumeBlockedBody.resumed).toBe(false);
    expect(resumeBlockedBody.run?.state).toBe("limited");

    // Owner clears codex health -> 204, and Resume now succeeds on codex.
    const clearRes = await req(`/api/t3/hosts/${host.id}/provider-health/codex`, { method: "DELETE" });
    expect(clearRes.status).toBe(204);

    const resumeOk = await req(`/api/tasks/${created.id}/t3-run/resume`, { method: "POST" });
    expect(resumeOk.status).toBe(200);
    const resumeOkBody = await resumeOk.json<T3ResumeRunResponse>();
    expect(resumeOkBody.resumed).toBe(true);
    expect(resumeOkBody.run).toMatchObject({
      state: "working",
      providerInstanceId: "codex",
      model: "gpt-codex",
    });
    expect(mcpToolCalls).toContain("t3_thread_configure");
    expect(mcpToolCalls).toContain("t3_thread_send");

    // Put run into stopped state and test Continue on route + 400 rejection for unconfirmed model.
    await store.updateAgentRunState(created.id, { state: "stopped", now: now + 10_000 });
    const badContinue = await req(`/api/tasks/${created.id}/t3-run/continue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selection: { providerInstanceId: "codex", model: "unconfirmed-model" } }),
    });
    expect(badContinue.status).toBe(400);

    const goodContinue = await req(`/api/tasks/${created.id}/t3-run/continue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selection: { providerInstanceId: "claudeAgent", model: "claude-opus" } }),
    });
    expect(goodContinue.status).toBe(200);
    const goodContinueBody = await goodContinue.json<T3TaskRunLiveResponse>();
    expect(goodContinueBody.run).toMatchObject({
      state: "working",
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
    });
  });
});
