import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "@bitig/core";
import migration0045 from "../migrations/0045_tearful_cargill.sql?raw";
import migration0046 from "../migrations/0046_project_memory_authoritative_contradiction.sql?raw";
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
  ...migration0045.split("--> statement-breakpoint").map((statement) => statement.trim()),
  ...migration0046.split("--> statement-breakpoint").map((statement) => statement.trim()),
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
    await store.create(PROJECT_A, {
      kind: "command",
      title: "Deploy",
      body: "Run make deploy after review.",
      tags: ["release"],
    });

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

    const result = await store.supersede(PROJECT_A, "entry-1", {
      kind: "convention",
      title: "Spaces",
      body: "Use two spaces.",
      tags: [],
    });

    expect(result.superseded).toMatchObject({ status: "superseded", supersededBy: "entry-2" });
    expect(result.replacement).toMatchObject({ id: "entry-2", status: "active", supersededBy: null });
    expect(await store.searchKeyword(PROJECT_A, "tabs")).toEqual([]);
    expect((await store.searchKeyword(PROJECT_A, "spaces")).map((entry) => entry.id)).toEqual(["entry-2"]);
    await expect(
      store.supersede(PROJECT_A, "entry-1", { kind: "convention", title: "x", body: "y", tags: [] }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(store.update(PROJECT_A, "entry-1", { body: "edit" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("never returns entries from another project", async () => {
    const store = newStore();
    await store.create(PROJECT_A, { kind: "glossary", title: "Shared word", body: "zebra", tags: [] });

    expect(await store.get(PROJECT_B, "entry-1")).toBeNull();
    expect(await store.searchKeyword(PROJECT_B, "zebra")).toEqual([]);
    await expect(store.update(PROJECT_B, "entry-1", { body: "moved" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      store.supersede(PROJECT_B, "entry-1", { kind: "glossary", title: "x", body: "y", tags: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("treats search input as plain words, not FTS5 syntax", async () => {
    const store = newStore();
    await store.create(PROJECT_A, { kind: "file_map", title: "Worker entry", body: "index routes", tags: [] });

    expect(await store.searchKeyword(PROJECT_A, `"unbalanced OR NEAR(`)).toEqual([]);
    expect(await store.searchKeyword(PROJECT_A, "   ")).toEqual([]);
  });

  it("lists entries with kind, status, tag, and contradiction filters and deletes cleanly", async () => {
    const store = newStore();
    const first = await store.create(PROJECT_A, {
      kind: "architecture",
      title: "API Layer",
      body: "Hono routes in worker.",
      tags: ["worker", "api"],
      authoritative: true,
      anchors: ["apps/worker/src/index.ts"],
    });
    const second = await store.create(PROJECT_A, {
      kind: "gotcha",
      title: "Needs check",
      body: "Old assumption.",
      tags: ["d1"],
    });
    await store.update(PROJECT_A, second.id, { status: "needs_verify" });
    await store.create(PROJECT_B, { kind: "gotcha", title: "Other project", body: "Isolated.", tags: ["d1"] });

    expect(first.authoritative).toBe(true);
    expect((await store.list(PROJECT_A)).map((entry) => entry.id)).toEqual([first.id, second.id]);
    expect((await store.list(PROJECT_A, { kind: "gotcha" })).map((entry) => entry.id)).toEqual([second.id]);
    expect((await store.list(PROJECT_A, { status: "needs_verify" })).map((entry) => entry.id)).toEqual([second.id]);
    expect((await store.list(PROJECT_A, { tag: "API" })).map((entry) => entry.id)).toEqual([first.id]);

    const verified = await store.markVerified(PROJECT_A, second.id);
    expect(verified.status).toBe("active");
    expect(verified.verifiedAt).toBe("2026-12-07T00:00:00.000Z");

    await store.delete(PROJECT_A, second.id);
    expect(await store.get(PROJECT_A, second.id)).toBeNull();
    expect(await store.searchKeyword(PROJECT_A, "assumption")).toEqual([]);
    await expect(store.delete(PROJECT_A, second.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("flags and resolves contradictions via keep_existing, apply_proposed, and supersede_with_proposed", async () => {
    const store = newStore();
    const contradiction = {
      proposedTitle: "New title",
      proposedBody: "Updated body from curator.",
      proposedTags: ["updated"],
      proposedAnchors: ["apps/web/src/App.tsx"],
      reason: "Newer handoff conflicts with existing note.",
      sourceTaskId: null,
      sourceRoleId: "developer",
      sourceCommit: "abc1234",
      flaggedAt: "2026-12-07T00:00:00.000Z",
    };

    const e1 = await store.create(PROJECT_A, { kind: "decision", title: "Old 1", body: "Keep me.", tags: ["orig"] });
    await store.flagContradiction(PROJECT_A, e1.id, contradiction);
    expect((await store.list(PROJECT_A, { hasContradiction: true })).map((item) => item.id)).toEqual([e1.id]);

    const kept = await store.resolveContradiction(PROJECT_A, e1.id, { action: "keep_existing" });
    expect(kept.superseded).toBeNull();
    expect(kept.entry).toMatchObject({
      id: e1.id,
      title: "Old 1",
      body: "Keep me.",
      authoritative: true,
      contradiction: null,
      status: "active",
      verifiedAt: "2026-12-07T00:00:00.000Z",
    });

    const e2 = await store.create(PROJECT_A, { kind: "decision", title: "Old 2", body: "Replace me.", tags: ["orig"] });
    await store.flagContradiction(PROJECT_A, e2.id, contradiction);
    const applied = await store.resolveContradiction(PROJECT_A, e2.id, { action: "apply_proposed" });
    expect(applied.superseded).toBeNull();
    expect(applied.entry).toMatchObject({
      id: e2.id,
      title: "New title",
      body: "Updated body from curator.",
      tags: ["updated"],
      anchors: ["apps/web/src/App.tsx"],
      authoritative: true,
      contradiction: null,
      status: "active",
    });

    const e3 = await store.create(PROJECT_A, {
      kind: "decision",
      title: "Old 3",
      body: "Supersede me.",
      tags: ["orig"],
    });
    await store.flagContradiction(PROJECT_A, e3.id, contradiction);
    const superseded = await store.resolveContradiction(PROJECT_A, e3.id, {
      action: "supersede_with_proposed",
      title: "Human merged title",
    });
    expect(superseded.superseded).toMatchObject({
      id: e3.id,
      status: "superseded",
      supersededBy: superseded.entry.id,
      contradiction: null,
    });
    expect(superseded.entry).toMatchObject({
      title: "Human merged title",
      body: "Updated body from curator.",
      authoritative: true,
      status: "active",
      verifiedAt: "2026-12-07T00:00:00.000Z",
    });
  });
});
