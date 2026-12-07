import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ModelSwitchRefusedError } from "@bitig/core";
import {
  DEGRADED_COOLDOWN_MS,
  TRANSIENT_RETRY_DELAY_MS,
  TRANSIENT_RETRY_PROMPT,
  continueAfterStop,
  isFailoverRun,
  resumeLimitedRun,
} from "../src/failover/continue";
import { applyD1Migrations } from "./helpers/d1-migrations";
import {
  HOST,
  MODELS,
  USAGE_LIMIT_TEXT,
  TRANSIENT_TEXT,
  NOT_FOUND_TEXT,
  NEON,
  setup,
  health,
  comments,
} from "./helpers/failover-continuation";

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
    expect(await fixture.read()).toMatchObject({
      providerInstanceId: "antigravity",
      failoverAttempt: 3,
      transientFailures: 3,
    });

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
    expect(run.providerHistory?.[0]).toMatchObject({
      sessionId: "thread-1",
      supersededBySessionId: "replacement-session",
    });
    expect(isFailoverRun(run)).toBe(false);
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
      expect.objectContaining({
        selection: expect.objectContaining(NEON) as unknown,
        worktreePath: "/worktrees/BIT-1",
      }),
    );
    expect(await health(fixture.store, fixture.now())).toEqual([]);
    expect(await fixture.read()).toMatchObject({ state: "working", threadId: "replacement-session", ...NEON });

    // The fresh session failing the same way is not a stale session any more.
    await fixture.stop(NOT_FOUND_TEXT);
    expect(fixture.runtime.launch).toHaveBeenCalledTimes(1);
    expect(await fixture.read()).toMatchObject({ providerInstanceId: "codex" });
  });
});
