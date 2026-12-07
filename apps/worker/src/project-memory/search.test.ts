import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ORGANISATION_ID, NotFoundError, PROJECT_MEMORY_HYBRID_CANDIDATE_LIMIT } from "@bitig/core";
import { D1ProjectMemoryStore, D1Storage } from "@bitig/storage-d1";
import { applyD1Migrations } from "../../test/helpers/d1-migrations";
import {
  PROJECT_MEMORY_EMBEDDING_DIMENSIONS,
  type ProjectMemoryVectorBindings,
} from "./vector-index";
import { getProjectMemoryEntry, searchProjectMemory } from "./search";

const DUMMY_VECTOR = Array.from({ length: PROJECT_MEMORY_EMBEDDING_DIMENSIONS }, () => 0.25);

function fakeVectors(
  semanticMatchesByQuery: Record<string, readonly string[]>,
): {
  readonly querySpy: ReturnType<typeof vi.fn>;
  readonly bindings: Pick<ProjectMemoryVectorBindings, "ai" | "index">;
} {
  let lastQueryText = "";
  const run = vi.fn((_model: string, input: { text: string[] }) => {
    lastQueryText = input.text[0] ?? "";
    return Promise.resolve({ data: [DUMMY_VECTOR] });
  });
  const querySpy = vi.fn(() => {
    const ids = semanticMatchesByQuery[lastQueryText] ?? [];
    return Promise.resolve({
      count: ids.length,
      matches: ids.map((id, index) => ({ id, score: 1 - index * 0.05 })),
    });
  });
  return {
    querySpy,
    bindings: {
      ai: { run },
      index: { query: querySpy },
    } as unknown as Pick<ProjectMemoryVectorBindings, "ai" | "index">,
  };
}

describe("hybrid project memory search", () => {
  const storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID });
  const store = new D1ProjectMemoryStore(env.DB);

  beforeEach(async () => {
    await applyD1Migrations(env.DB);
  });

  it("finds exact command names via FTS5, paraphrased questions via Vectorize, and boosts overlap with RRF", async () => {
    const projectA = await storage.createProject({ name: "Alpha" });
    const projectB = await storage.createProject({ name: "Beta" });

    const migrateCmd = await store.create(projectA.id, {
      kind: "command",
      title: "Apply local D1 schema",
      body: "Run make migrate-local before booting the dev server.",
      tags: ["d1", "local"],
      anchors: ["Makefile", "packages/storage-d1/migrations"],
    });
    const deployCmd = await store.create(projectA.id, {
      kind: "command",
      title: "Ship release",
      body: "Run make deploy after review; also verify make migrate-local first.",
      tags: ["release"],
      anchors: ["Makefile"],
    });
    const needsVerifyEntry = await store.create(projectA.id, {
      kind: "gotcha",
      title: "D1 batch limit",
      body: "Keep D1 bind parameters below 100 per prepared statement.",
      tags: ["d1"],
      anchors: ["packages/storage-d1/src/project-memory-store.ts"],
    });
    await store.update(projectA.id, needsVerifyEntry.id, { status: "needs_verify" });

    const foreignEntry = await store.create(projectB.id, {
      kind: "command",
      title: "Foreign command",
      body: "Run make migrate-local in Beta.",
      tags: ["d1"],
    });

    const vectors = fakeVectors({
      "make migrate-local": [deployCmd.id, migrateCmd.id, foreignEntry.id],
      "how do I update my local SQLite database schema?": [migrateCmd.id, needsVerifyEntry.id, foreignEntry.id],
    });

    // Exact command keyword query: both entries match FTS5 and Vectorize, foreign entry dropped by D1 hydration.
    const exact = await searchProjectMemory(
      { store, vectors: vectors.bindings },
      projectA.id,
      { query: "make migrate-local" },
    );
    expect(exact.entries.map((entry) => entry.id)).toEqual(expect.arrayContaining([migrateCmd.id, deployCmd.id]));
    expect(exact.entries.some((entry) => entry.id === foreignEntry.id)).toBe(false);
    expect(exact.entries[0]?.matchedBy).toEqual(["keyword", "semantic"]);
    expect(vectors.querySpy).toHaveBeenCalledWith(
      DUMMY_VECTOR,
      expect.objectContaining({
        topK: PROJECT_MEMORY_HYBRID_CANDIDATE_LIMIT,
        namespace: projectA.id,
        filter: { status: { $ne: "superseded" } },
      }),
    );

    // Paraphrased semantic question: FTS5 returns nothing, Vectorize returns migrateCmd + needsVerifyEntry.
    const semantic = await searchProjectMemory(
      { store, vectors: vectors.bindings },
      projectA.id,
      { query: "how do I update my local SQLite database schema?" },
    );
    expect(semantic.entries.map((entry) => [entry.id, entry.status, entry.matchedBy])).toEqual([
      [migrateCmd.id, "active", ["semantic"]],
      [needsVerifyEntry.id, "needs_verify", ["semantic"]],
    ]);
  });

  it("enforces kind, tags, paths, role_scope, limit, and excludes stale superseded entries", async () => {
    const project = await storage.createProject({ name: "Scoped" });

    const shared = await store.create(project.id, {
      kind: "gotcha",
      title: "Shared worker gotcha",
      body: "Always pass AbortSignal to storage calls.",
      tags: ["worker", "Abort"],
      roleScope: "all",
      anchors: ["apps/worker/src/index.ts"],
    });
    const devOnly = await store.create(project.id, {
      kind: "gotcha",
      title: "Developer worker gotcha",
      body: "Always pass AbortSignal in Hono routes.",
      tags: ["worker", "hono"],
      roleScope: "junior-web-developer",
      anchors: ["apps/worker/src/routes/mcp.ts"],
    });
    const opsOnly = await store.create(project.id, {
      kind: "gotcha",
      title: "Ops worker gotcha",
      body: "Always pass AbortSignal when rotating wrangler secrets.",
      tags: ["worker", "secrets"],
      roleScope: "devops-engineer",
      anchors: ["apps/worker/wrangler.jsonc"],
    });
    const retired = await store.create(project.id, {
      kind: "gotcha",
      title: "Retired gotcha",
      body: "Always pass AbortSignal old rule.",
      tags: ["worker"],
      roleScope: "all",
    });
    await store.supersede(project.id, retired.id, {
      kind: "gotcha",
      title: "Replacement gotcha",
      body: "Replacement rule without keyword.",
      tags: ["worker"],
    });

    // Simulate Vectorize returning a stale superseded entry, an ops-only entry, and devOnly ahead of shared.
    const vectors = fakeVectors({
      AbortSignal: [retired.id, opsOnly.id, devOnly.id, shared.id],
    });

    const forDev = await searchProjectMemory(
      { store, vectors: vectors.bindings },
      project.id,
      { query: "AbortSignal", kind: "gotcha", tags: ["worker"], paths: ["apps/worker/src"] },
      { allowedRoleScopes: ["junior-web-developer"] },
    );
    expect(forDev.entries.map((entry) => entry.id)).toHaveLength(2);
    expect(forDev.entries.map((entry) => entry.id)).toEqual(expect.arrayContaining([devOnly.id, shared.id]));
    expect(forDev.entries.some((entry) => entry.id === opsOnly.id || entry.id === retired.id)).toBe(false);

    const limited = await searchProjectMemory(
      { store, vectors: vectors.bindings },
      project.id,
      { query: "AbortSignal", limit: 1 },
      { allowedRoleScopes: ["junior-web-developer"] },
    );
    expect(limited.entries).toHaveLength(1);
  });

  it("falls back to FTS5 keyword results when semantic search fails", async () => {
    const project = await storage.createProject({ name: "Offline" });
    const cmd = await store.create(project.id, {
      kind: "command",
      title: "Run workspace check",
      body: "Execute make check before committing.",
      tags: ["ci"],
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const brokenVectors = {
        ai: { run: vi.fn(() => Promise.reject(new Error("AI binding offline"))) },
        index: { query: vi.fn() },
      } as unknown as Pick<ProjectMemoryVectorBindings, "ai" | "index">;

      const result = await searchProjectMemory(
        { store, vectors: brokenVectors },
        project.id,
        { query: "make check" },
      );
      expect(result.entries.map((entry) => [entry.id, entry.matchedBy])).toEqual([[cmd.id, ["keyword"]]]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("loads one entry with anchors and source while enforcing project and role isolation", async () => {
    const projectA = await storage.createProject({ name: "Project A" });
    const projectB = await storage.createProject({ name: "Project B" });
    const task = await storage.saveTask({ projectId: projectA.id, title: "Source task" });

    const opsEntry = await store.create(projectA.id, {
      kind: "decision",
      title: "Production deploy guard",
      body: "Require manual confirmation before production deploys.",
      tags: ["deploy"],
      roleScope: "devops-engineer",
      sourceTaskId: task.id,
      sourceRoleId: "01a30000-0000-7000-8000-000000000004",
      sourceCommit: "abc1234",
      anchors: ["scripts/release/deploy.mjs"],
    });

    const loaded = await getProjectMemoryEntry({ store }, projectA.id, opsEntry.id, {
      allowedRoleScopes: ["devops-engineer"],
    });
    expect(loaded).toMatchObject({
      id: opsEntry.id,
      projectId: projectA.id,
      anchors: ["scripts/release/deploy.mjs"],
      sourceTaskId: task.id,
      sourceRoleId: "01a30000-0000-7000-8000-000000000004",
      sourceCommit: "abc1234",
    });

    await expect(
      getProjectMemoryEntry({ store }, projectB.id, opsEntry.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getProjectMemoryEntry({ store }, projectA.id, opsEntry.id, { allowedRoleScopes: ["marketing-assistant"] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
