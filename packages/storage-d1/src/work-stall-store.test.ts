import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, type DetectedWorkStall } from "@bitig/core";
import migration from "../migrations/0060_redundant_solo.sql?raw";
import { applyMigrations, runStatements } from "./test-helpers/t3-store-fixtures";
import { D1WorkStallStore } from "./work-stall-store";

const OTHER_ORG_ID = "01a10000-0000-7000-8000-000000000002";
const TASK_ID = "01a1e22a-001e-7284-b821-87e76f3986a7";
const SINCE = "2026-12-14T09:00:00.000Z";
const NOW = Date.parse("2026-12-14T10:00:00.000Z");
const LATER = Date.parse("2026-12-14T11:00:00.000Z");

const STALL: DetectedWorkStall = {
  subject: "task",
  subjectId: TASK_ID,
  taskId: TASK_ID,
  queueId: null,
  queueEntryId: null,
  code: "run_ended",
  reason: "The run ended.",
  since: SINCE,
};

describe("D1WorkStallStore (#BIT-456)", () => {
  let store: D1WorkStallStore;

  beforeEach(async () => {
    await runStatements([
      "DROP TABLE IF EXISTS `work_stalls`",
      "DROP TABLE IF EXISTS `work_queue_items`",
      "DROP TABLE IF EXISTS `work_queues`",
      "DROP TABLE IF EXISTS `tasks`",
      "DROP TABLE IF EXISTS `organisations`",
      "CREATE TABLE `organisations` (`id` text PRIMARY KEY NOT NULL)",
      "CREATE TABLE `tasks` (`id` text PRIMARY KEY NOT NULL)",
      "CREATE TABLE `work_queues` (`id` text PRIMARY KEY NOT NULL)",
      `INSERT INTO organisations (id) VALUES ('${DEFAULT_ORGANISATION_ID}'), ('${OTHER_ORG_ID}')`,
      `INSERT INTO tasks (id) VALUES ('${TASK_ID}')`,
    ]);
    await applyMigrations(migration);
    store = new D1WorkStallStore(env.DB, DEFAULT_ORGANISATION_ID);
  });

  it("keeps one stall, with its identity and start, while the reason changes", async () => {
    const [opened] = await store.sync([], [STALL], NOW);
    expect(opened).toMatchObject({ ...STALL, detectedAt: "2026-12-14T10:00:00.000Z", clearedAt: null });

    const open = await store.listOpen();
    expect(await store.sync(open, [STALL], LATER)).toEqual([]);

    const moved = { ...STALL, reason: "The run failed.", since: "2026-12-14T10:30:00.000Z" };
    const [updated] = await store.sync(open, [moved], LATER);
    expect(updated).toMatchObject({ id: opened?.id, reason: "The run failed.", since: SINCE });
  });

  it("clears a stall that is gone and gives the next one a new identity", async () => {
    const [first] = await store.sync([], [STALL], NOW);
    const [cleared] = await store.sync(await store.listOpen(), [], LATER);
    expect(cleared).toMatchObject({ id: first?.id, clearedAt: "2026-12-14T11:00:00.000Z" });
    expect(await store.listOpen()).toEqual([]);

    const [second] = await store.sync([], [STALL], LATER);
    expect(second?.id).not.toBe(first?.id);
  });

  it("reports a stall once when two sweeps find it at the same time", async () => {
    const changes = await Promise.all([store.sync([], [STALL], NOW), store.sync([], [STALL], NOW)]);
    expect(changes.flat()).toHaveLength(1);
    expect(await store.listOpen()).toHaveLength(1);
  });

  it("does not read or clear another organisation's stalls", async () => {
    const opened = await store.sync([], [STALL], NOW);
    const other = new D1WorkStallStore(env.DB, OTHER_ORG_ID);
    expect(await other.listOpen()).toEqual([]);
    expect(await other.get(opened[0]?.id ?? "")).toBeUndefined();
    expect(await other.sync(opened, [], LATER)).toEqual([]);
    expect(await store.listOpen()).toHaveLength(1);
  });
});
