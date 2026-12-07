import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentRun } from "@bitig/core";
import migration from "../migrations/0033_run_milestones.sql?raw";
import { D1RunMilestoneStore } from "./run-milestone-store";

const NOW = Date.parse("2026-12-03T12:00:00.000Z");
const RUN: AgentRun = {
  id: "01940000-0000-7000-8000-000000000001",
  taskId: "01940000-0000-7000-8000-000000000002",
  t3ProjectId: "project",
  threadId: "thread",
  state: "working",
  startedAt: new Date(NOW).toISOString(),
  updatedAt: new Date(NOW).toISOString(),
};

describe("durable stuck alert deduplication", () => {
  beforeEach(async () => {
    await env.DB.prepare("DROP TABLE IF EXISTS run_milestones").run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS tasks (id text PRIMARY KEY NOT NULL)").run();
    await env.DB.prepare("INSERT OR IGNORE INTO tasks (id) VALUES (?)").bind(RUN.taskId).run();
    for (const statement of migration.split("--> statement-breakpoint")) await env.DB.prepare(statement.trim()).run();
  });

  it("inserts once across concurrent requests and restarted stores, retaining the original evidence", async () => {
    const input = {
      run: RUN,
      now: NOW,
      detail: { kind: "stuck" as const, reason: "idle" as const, summary: "No events", lines: ["Last event: noon"] },
    };
    const first = new D1RunMilestoneStore(env.DB);
    const saved = await Promise.all([first.saveStuck(input), first.saveStuck(input)]);
    expect(saved.filter(Boolean)).toHaveLength(1);
    const restarted = new D1RunMilestoneStore(env.DB);
    expect(
      await restarted.saveStuck({ ...input, now: NOW + 1_000, detail: { ...input.detail, lines: ["New evidence"] } }),
    ).toBeUndefined();
    expect(await restarted.listByTask(RUN.taskId)).toMatchObject([{ detail: { lines: ["Last event: noon"] } }]);
    expect(await restarted.saveStuck({ ...input, detail: { ...input.detail, reason: "command_loop" } })).toBeDefined();
    expect(
      await restarted.saveStuck({ ...input, run: { ...RUN, id: "01940000-0000-7000-8000-000000000003" } }),
    ).toBeDefined();
    expect(await restarted.listByTask(RUN.taskId)).toHaveLength(3);
    expect(await restarted.listStuck(RUN.taskId, RUN.id)).toHaveLength(2);
    expect(await restarted.listStuck("another-task", RUN.id)).toEqual([]);
  });
});
