import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migration0045 from "../migrations/0045_tearful_cargill.sql?raw";
import migration0046 from "../migrations/0046_project_memory_authoritative_contradiction.sql?raw";
import migration0047 from "../migrations/0047_memory_curation.sql?raw";
import migration0048 from "../migrations/0048_long_tattoo.sql?raw";
import { D1ProjectBriefStore } from "./project-brief-store";
import { D1ProjectMemoryStore } from "./project-memory-store";

const PROJECT = "project-a";
const GENERATED_AT = Date.parse("2026-12-07T00:00:00.000Z");
const EDITED_AT = Date.parse("2026-12-07T01:00:00.000Z");
const MEMORY_CHANGED_AT = Date.parse("2026-12-07T02:00:00.000Z");

const STATEMENTS = [
  "DROP TABLE IF EXISTS `project_briefs`",
  "DROP TABLE IF EXISTS `project_brief_state`",
  "DROP TABLE IF EXISTS `memory_curation_items`",
  "DROP TABLE IF EXISTS `memory_anchors`",
  "DROP TABLE IF EXISTS `project_memory_fts`",
  "DROP TABLE IF EXISTS `project_memory`",
  "DROP TABLE IF EXISTS `tasks`",
  "DROP TABLE IF EXISTS `projects`",
  "CREATE TABLE `projects` (`id` text PRIMARY KEY NOT NULL)",
  "CREATE TABLE `tasks` (`id` text PRIMARY KEY NOT NULL)",
  ...[migration0045, migration0046, migration0047, migration0048]
    .flatMap((migration) => migration.split("--> statement-breakpoint"))
    .map((statement) => statement.trim()),
];

describe("D1ProjectBriefStore", () => {
  beforeEach(async () => {
    for (const statement of STATEMENTS) {
      if (statement.length > 0) await env.DB.prepare(statement).run();
    }
    await env.DB.prepare("INSERT INTO projects (id) VALUES (?)").bind(PROJECT).run();
  });

  it("returns null until a brief is stored", async () => {
    expect(await new D1ProjectBriefStore(env.DB).get(PROJECT)).toBeNull();
  });

  it("keeps a generated brief replaceable by the next generation", async () => {
    const store = new D1ProjectBriefStore(env.DB);
    expect(await store.saveGenerated(PROJECT, "First brief.", GENERATED_AT)).toBe(true);
    expect(await store.saveGenerated(PROJECT, "Second brief.", EDITED_AT)).toBe(true);
    expect(await store.get(PROJECT)).toEqual({
      body: "Second brief.",
      generatedAt: EDITED_AT,
      pinned: false,
      dirtyAt: null,
    });
  });

  it("does not overwrite a pinned brief with a generated one", async () => {
    const store = new D1ProjectBriefStore(env.DB);
    await store.savePinned(PROJECT, "Person's brief.", EDITED_AT);
    expect(await store.saveGenerated(PROJECT, "Generated brief.", GENERATED_AT)).toBe(false);
    expect((await store.get(PROJECT))?.body).toBe("Person's brief.");
  });

  it("removes a pinned brief on unpin but keeps a generated one", async () => {
    const store = new D1ProjectBriefStore(env.DB);
    await store.saveGenerated(PROJECT, "Generated brief.", GENERATED_AT);
    await store.unpin(PROJECT);
    expect((await store.get(PROJECT))?.body).toBe("Generated brief.");

    await store.savePinned(PROJECT, "Person's brief.", EDITED_AT);
    await store.unpin(PROJECT);
    expect(await store.get(PROJECT)).toBeNull();
  });

  it("reports a memory change after the brief was generated as dirty", async () => {
    const store = new D1ProjectBriefStore(env.DB);
    await store.saveGenerated(PROJECT, "Generated brief.", GENERATED_AT);
    const memory = new D1ProjectMemoryStore(env.DB, { now: () => MEMORY_CHANGED_AT });
    await memory.create(PROJECT, { kind: "command", title: "Deploy", body: "Run make deploy.", tags: [] });
    expect((await store.get(PROJECT))?.dirtyAt).toBe(MEMORY_CHANGED_AT);
  });
});
