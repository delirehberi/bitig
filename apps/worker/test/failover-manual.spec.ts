import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ValidationError } from "@bitig/core";
import { TRANSIENT_RETRY_PROMPT, continueRunOnModel, listRunContinueOptions, resumeLimitedRunNow } from "../src/failover/continue";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { HOST, START, HOUR_MS, USAGE_LIMIT_TEXT, TRANSIENT_TEXT, setup, comments } from "./helpers/failover-continuation";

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
});
