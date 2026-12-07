import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migration from "../migrations/0032_provider_failover.sql?raw";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { D1ProviderFailoverStore } from "./provider-failover-store";

const HOST_ID = "01a1e22a-0000-7000-8000-000000000010";
const OTHER_HOST_ID = "01a1e22a-0000-7000-8000-000000000011";
const CLAUDE = "claudeAgent";
const CODEX = "codex";
const GEMINI = "gemini-antigravity";
const NOW = Date.parse("2026-12-03T06:00:00.000Z");
const RESET = Date.parse("2026-12-03T11:00:00.000Z");
const AFTER_RESET = Date.parse("2026-12-03T12:00:00.000Z");
const NOW_ISO = "2026-12-03T06:00:00.000Z";
const RESET_ISO = "2026-12-03T11:00:00.000Z";

/** Pre-0032 shape of the tables this migration touches; the migration is applied on top. */
const SETUP = [
  "DROP TABLE IF EXISTS `model_levels`",
  "DROP TABLE IF EXISTS `provider_health`",
  "DROP TABLE IF EXISTS `host_provider_orders`",
  "DROP TABLE IF EXISTS `run_level_models`",
  "DROP TABLE IF EXISTS `run_levels`",
  "DROP TABLE IF EXISTS `agent_runs`",
  "DROP TABLE IF EXISTS `organisations`",
  "CREATE TABLE `organisations` (`id` text PRIMARY KEY NOT NULL, `name` text NOT NULL)",
  "CREATE TABLE `run_levels` (`org_id` text NOT NULL, `key` text NOT NULL, `label` text NOT NULL, `description` text NOT NULL, `sort_order` integer NOT NULL, `created_at` integer NOT NULL, `updated_at` integer NOT NULL)",
  "CREATE TABLE `run_level_models` (`org_id` text NOT NULL, `level_key` text NOT NULL, `host_id` text, `provider_instance_id` text NOT NULL, `model` text NOT NULL, `options` text, `updated_at` integer NOT NULL)",
  "CREATE TABLE `agent_runs` (`id` text PRIMARY KEY NOT NULL, `task_id` text NOT NULL, `state` text NOT NULL)",
];

function statementsOf(sqlText: string): string[] {
  return sqlText
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

describe("D1ProviderFailoverStore (BIT-294)", () => {
  let store: D1ProviderFailoverStore;

  beforeEach(async () => {
    for (const statement of SETUP) {
      await env.DB.prepare(statement).run();
    }
    await env.DB.prepare("INSERT INTO organisations (id, name) VALUES (?, ?)")
      .bind(DEFAULT_ORGANISATION_ID, "Bitig")
      .run();
    await env.DB.prepare(
      "INSERT INTO run_levels (org_id, key, label, description, sort_order, created_at, updated_at) VALUES (?, 'strong', 'Strong', '', 0, 0, 0), (?, 'standard', 'Standard', '', 1, 0, 0)",
    )
      .bind(DEFAULT_ORGANISATION_ID, DEFAULT_ORGANISATION_ID)
      .run();
    await env.DB.prepare(
      "INSERT INTO run_level_models (org_id, level_key, host_id, provider_instance_id, model, options, updated_at) VALUES (?, 'strong', ?, ?, 'claude-opus-5-5', ?, 0), (?, 'standard', NULL, ?, 'claude-sonnet-5-5', NULL, 0)",
    )
      .bind(
        DEFAULT_ORGANISATION_ID,
        HOST_ID,
        CLAUDE,
        '[{"id":"effort","value":"high"}]',
        DEFAULT_ORGANISATION_ID,
        CLAUDE,
      )
      .run();
    for (const statement of statementsOf(migration)) {
      await env.DB.prepare(statement).run();
    }
    store = new D1ProviderFailoverStore(env.DB);
  });

  it("turns existing run level models into confirmed rank-0 mappings", async () => {
    const levels = await store.listModelLevels(HOST_ID);

    expect(levels).toContainEqual({
      hostId: HOST_ID,
      providerInstanceId: CLAUDE,
      model: "claude-opus-5-5",
      options: [{ id: "effort", value: "high" }],
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
    });
    expect(levels).toContainEqual(
      expect.objectContaining({ hostId: null, model: "claude-sonnet-5-5", levelKey: "standard" }),
    );
  });

  it("lets a host's own mapping override the org default for the same model only on that host", async () => {
    await store.setModelLevel({
      hostId: HOST_ID,
      providerInstanceId: CLAUDE,
      model: "claude-sonnet-5-5",
      levelKey: "strong",
      rank: 0,
      status: "suggested",
      source: "rule",
      now: NOW,
    });

    const onHost = await store.listModelLevels(HOST_ID);
    const onOtherHost = await store.listModelLevels(OTHER_HOST_ID);

    expect(onHost.find((entry) => entry.model === "claude-sonnet-5-5")).toMatchObject({
      hostId: HOST_ID,
      levelKey: "strong",
      status: "suggested",
    });
    expect(onOtherHost.find((entry) => entry.model === "claude-sonnet-5-5")).toMatchObject({
      hostId: null,
      levelKey: "standard",
    });
  });

  it("replaces one scope's mappings at once and leaves the other scopes alone (BIT-296)", async () => {
    const entries = Array.from({ length: 12 }, (_, index) => ({
      providerInstanceId: CODEX,
      model: `gpt-${String(index)}`,
      levelKey: "standard",
      rank: index,
      status: index === 0 ? ("rejected" as const) : ("suggested" as const),
      source: "router" as const,
    }));

    await store.replaceModelLevels(HOST_ID, entries, NOW);
    const hostScope = await store.listModelLevelScope(HOST_ID);

    expect(hostScope).toHaveLength(12);
    expect(hostScope.map((entry) => entry.model)).not.toContain("claude-opus-5-5");
    expect(hostScope[0]).toMatchObject({ hostId: HOST_ID, model: "gpt-0", status: "rejected", rank: 0 });
    expect(await store.listModelLevelScope(null)).toEqual([
      expect.objectContaining({ hostId: null, model: "claude-sonnet-5-5", levelKey: "standard" }),
    ]);

    await store.replaceModelLevels(null, [], NOW);
    expect(await store.listModelLevelScope(null)).toEqual([]);
    expect(await store.listModelLevelScope(HOST_ID)).toHaveLength(12);
  });

  it("records a limit per host and provider scope, replacing the previous row for that scope", async () => {
    await store.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: CLAUDE,
      status: "limited",
      untilSource: "parsed",
      until: RESET,
      now: NOW,
      reason: "hit limit",
    });
    await store.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: CLAUDE,
      status: "degraded",
      untilSource: "default",
      until: RESET,
      now: NOW,
      reason: "overloaded",
    });

    const active = await store.listActiveProviderHealth(HOST_ID, NOW);

    expect(active).toEqual([
      {
        hostId: HOST_ID,
        providerInstanceId: CLAUDE,
        pool: "",
        status: "degraded",
        since: NOW_ISO,
        until: RESET_ISO,
        untilSource: "default",
        reason: "overloaded",
      },
    ]);
    expect(await store.listActiveProviderHealth(OTHER_HOST_ID, NOW)).toEqual([]);
  });

  it("drops a limit from the active list once its window has passed", async () => {
    await store.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: CLAUDE,
      status: "limited",
      untilSource: "runtime",
      until: RESET,
      now: NOW,
    });

    expect(await store.listActiveProviderHealth(HOST_ID, AFTER_RESET)).toEqual([]);
  });

  it("lists active provider health across hosts and clears a provider's health row (#BIT-301)", async () => {
    await store.recordProviderHealth({
      hostId: HOST_ID,
      providerInstanceId: CLAUDE,
      status: "limited",
      untilSource: "parsed",
      until: RESET,
      now: NOW,
      reason: "Claude at limit",
    });
    await store.recordProviderHealth({
      hostId: OTHER_HOST_ID,
      providerInstanceId: CODEX,
      status: "degraded",
      untilSource: "default",
      until: RESET,
      now: NOW,
      reason: "529 overloaded",
    });

    const all = await store.listAllActiveProviderHealth(NOW);
    expect(all.map((entry) => `${entry.hostId}:${entry.providerInstanceId}:${entry.status}`)).toEqual([
      `${HOST_ID}:${CLAUDE}:limited`,
      `${OTHER_HOST_ID}:${CODEX}:degraded`,
    ]);

    expect(await store.clearProviderHealth(HOST_ID, CLAUDE)).toBe(true);
    expect(await store.clearProviderHealth(HOST_ID, CLAUDE)).toBe(false);
    expect(await store.listActiveProviderHealth(HOST_ID, NOW)).toEqual([]);
    expect(await store.listActiveProviderHealth(OTHER_HOST_ID, NOW)).toHaveLength(1);
  });

  it("builds the default Claude, OpenAI, Gemini order from the host's providers until one is saved", async () => {
    const hostProviders = [
      { providerInstanceId: GEMINI, family: "gemini" as const },
      { providerInstanceId: CODEX, family: "openai" as const },
      { providerInstanceId: CLAUDE, family: "claude" as const },
    ];

    expect(await store.getHostProviderOrder(HOST_ID, hostProviders)).toEqual([CLAUDE, CODEX, GEMINI]);

    await store.saveHostProviderOrder(HOST_ID, [CODEX, CLAUDE], NOW);
    expect(await store.getHostProviderOrder(HOST_ID, hostProviders)).toEqual([CODEX, CLAUDE]);
    expect(await store.getHostProviderOrder(OTHER_HOST_ID, hostProviders)).toEqual([CLAUDE, CODEX, GEMINI]);

    await store.saveHostProviderOrder(HOST_ID, [], NOW);
    expect(await store.getHostProviderOrder(HOST_ID, hostProviders)).toEqual([CLAUDE, CODEX, GEMINI]);
  });

  it("gives agent runs the failover columns with safe defaults", async () => {
    await env.DB.prepare("INSERT INTO agent_runs (id, task_id, state) VALUES ('run-1', 'task-1', 'working')").run();

    const row = await env.DB.prepare(
      "SELECT resume_at, failover_attempt, transient_failures, provider_history FROM agent_runs WHERE id = 'run-1'",
    ).first<{
      resume_at: number | null;
      failover_attempt: number;
      transient_failures: number;
      provider_history: string | null;
    }>();

    expect(row).toEqual({ resume_at: null, failover_attempt: 0, transient_failures: 0, provider_history: null });
  });
});
