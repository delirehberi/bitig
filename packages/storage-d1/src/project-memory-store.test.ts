import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "@bitig/core";
import migration from "../migrations/0045_tearful_cargill.sql?raw";
import { D1ProjectMemoryStore } from "./project-memory-store";

const PROJECT_A = "project-a";
const PROJECT_B = "project-b";
const FIXED_TIME = Date.parse("2026-12-07T00:00:00.000Z");

const STATEMENTS = [
  "DROP TABLE IF EXISTS `memory_anchors`",
  "DROP TABLE IF EXISTS `project_memory_fts`",
  "DROP TABLE IF EXISTS `project_memory`",
  "DROP TABLE IF EXISTS `tasks`",
  "DROP TABLE IF EXISTS `projects`",
  "CREATE TABLE `projects` (`id` text PRIMARY KEY NOT NULL)",
  "CREATE TABLE `tasks` (`id` text PRIMARY KEY NOT NULL)",
  ...migration.split("--> statement-breakpoint").map((statement) => statement.trim()),
];

function newStore(): D1ProjectMemoryStore {
  let sequence = 0;
  return new D1ProjectMemoryStore(env.DB, {
    generateId: () => {
      sequence += 1;
      return `entry-${String(sequence)}`;
    },
    now: () => FIXED_TIME,
  });
}

describe("D1ProjectMemoryStore", () => {
  beforeEach(async () => {
    for (const statement of STATEMENTS) {
      if (statement.length > 0) await env.DB.prepare(statement).run();
    }
    await env.DB.batch([
      env.DB.prepare("INSERT INTO projects (id) VALUES (?)").bind(PROJECT_A),
      env.DB.prepare("INSERT INTO projects (id) VALUES (?)").bind(PROJECT_B),
    ]);
  });

  it("reads back what was written, including tags and anchors", async () => {
    const store = newStore();
    const created = await store.create(PROJECT_A, {
      kind: "gotcha",
      title: "Vectorize metadata indexes first",
      body: "Create metadata indexes before inserting vectors or filters ignore them.",
      tags: ["vectorize", "index"],
      roleScope: "developer",
      anchors: ["apps/worker/wrangler.jsonc"],
    });

    expect(created).toMatchObject({
      id: "entry-1",
      projectId: PROJECT_A,
      status: "active",
      roleScope: "developer",
      tags: ["vectorize", "index"],
      anchors: ["apps/worker/wrangler.jsonc"],
      updatedAt: "2026-12-07T00:00:00.000Z",
    });
    expect(await store.get(PROJECT_A, "entry-1")).toEqual(created);
  });

  it("finds entries by keyword right after they are written", async () => {
    const store = newStore();
    await store.create(PROJECT_A, { kind: "command", title: "Deploy", body: "Run make deploy after review.", tags: ["release"] });

    expect((await store.searchKeyword(PROJECT_A, "deploy")).map((entry) => entry.id)).toEqual(["entry-1"]);
    expect((await store.searchKeyword(PROJECT_A, "release")).map((entry) => entry.id)).toEqual(["entry-1"]);
  });

  it("keeps the keyword index in step with edits and deletes", async () => {
    const store = newStore();
    await store.create(PROJECT_A, { kind: "decision", title: "Auth", body: "Use sessions.", tags: [] });

    await store.update(PROJECT_A, "entry-1", { body: "Use Nostr keys." });
    expect(await store.searchKeyword(PROJECT_A, "sessions")).toEqual([]);
    expect((await store.searchKeyword(PROJECT_A, "nostr")).map((entry) => entry.id)).toEqual(["entry-1"]);

    await env.DB.prepare("DELETE FROM project_memory WHERE id = ?").bind("entry-1").run();
    expect(await store.searchKeyword(PROJECT_A, "nostr")).toEqual([]);
  });

  it("supersedes an entry, hides it from keyword search and blocks a second supersede", async () => {
    const store = newStore();
    await store.create(PROJECT_A, { kind: "convention", title: "Tabs", body: "Use tabs.", tags: [] });

    const result = await store.supersede(PROJECT_A, "entry-1", { kind: "convention", title: "Spaces", body: "Use two spaces.", tags: [] });

    expect(result.superseded).toMatchObject({ status: "superseded", supersededBy: "entry-2" });
    expect(result.replacement).toMatchObject({ id: "entry-2", status: "active", supersededBy: null });
    expect(await store.searchKeyword(PROJECT_A, "tabs")).toEqual([]);
    expect((await store.searchKeyword(PROJECT_A, "spaces")).map((entry) => entry.id)).toEqual(["entry-2"]);
    await expect(store.supersede(PROJECT_A, "entry-1", { kind: "convention", title: "x", body: "y", tags: [] }))
      .rejects.toBeInstanceOf(ValidationError);
    await expect(store.update(PROJECT_A, "entry-1", { body: "edit" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("never returns entries from another project", async () => {
    const store = newStore();
    await store.create(PROJECT_A, { kind: "glossary", title: "Shared word", body: "zebra", tags: [] });

    expect(await store.get(PROJECT_B, "entry-1")).toBeNull();
    expect(await store.searchKeyword(PROJECT_B, "zebra")).toEqual([]);
    await expect(store.update(PROJECT_B, "entry-1", { body: "moved" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(store.supersede(PROJECT_B, "entry-1", { kind: "glossary", title: "x", body: "y", tags: [] }))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it("treats search input as plain words, not FTS5 syntax", async () => {
    const store = newStore();
    await store.create(PROJECT_A, { kind: "file_map", title: "Worker entry", body: "index routes", tags: [] });

    expect(await store.searchKeyword(PROJECT_A, `"unbalanced OR NEAR(`)).toEqual([]);
    expect(await store.searchKeyword(PROJECT_A, "   ")).toEqual([]);
  });
});
