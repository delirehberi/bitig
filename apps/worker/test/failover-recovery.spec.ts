import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type AgentRun } from "@bitig/core";
import {
  CONTINUATION_LEASE_MS,
  continueAfterStop,
  isFailoverStop,
  resumeLimitedRun,
  type FailoverDeps,
} from "../src/failover/continue";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { HOST, START, HOUR_MS, USAGE_LIMIT_TEXT, TRANSIENT_TEXT, setup } from "./helpers/failover-continuation";

/** The run left its provider and holds no continuation lease. */
function expectLeftWithoutLease(run: AgentRun): void {
  const current = run.providerHistory?.at(-1);
  expect(current?.leftAt).toBeDefined();
  expect(current?.leasing).toBeUndefined();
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
    if (!deferred) throw new Error("Expected a paused run");
    expect(deferred.state).toBe("limited");
    expect(deferred.resumeAt).toBe(new Date(fixture.now()).toISOString());
    expectLeftWithoutLease(deferred);
    expect(fixture.runtime.switchModel).not.toHaveBeenCalled();
    expect(fixture.runtime.send).not.toHaveBeenCalled();

    // Attempting to resume while the blocker still holds the slot leaves the paused run untouched.
    fixture.advance(5_000);
    await resumeLimitedRun(fixture.deps, await fixture.read());
    const stillPaused = await fixture.read();
    expect(stillPaused.state).toBe("limited");
    expect(stillPaused.failoverAttempt).toBeUndefined();
    expectLeftWithoutLease(stillPaused);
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
