import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { D1ProjectMemoryStore, D1Storage } from "@bitig/storage-d1";
import { applyD1Migrations } from "../../test/helpers/d1-migrations";
import { flagProjectMemoryForChangedPaths } from "./changed-paths";
import { searchProjectMemory } from "./search";
import { PROJECT_MEMORY_EMBEDDING_DIMENSIONS, type ProjectMemoryVectorBindings } from "./vector-index";

const EMBEDDING = Array.from({ length: PROJECT_MEMORY_EMBEDDING_DIMENSIONS }, () => 0.5);

function createVectors() {
  const upsert = vi.fn<(vectors: readonly VectorizeVector[]) => Promise<unknown>>(() => Promise.resolve(undefined));
  const bindings = {
    ai: { run: vi.fn(() => Promise.resolve({ data: [EMBEDDING] })) },
    index: { upsert },
  } as unknown as ProjectMemoryVectorBindings;
  return { bindings, upsert };
}

describe("flagProjectMemoryForChangedPaths (#BIT-240)", () => {
  const storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID });
  const memoryStore = new D1ProjectMemoryStore(env.DB);

  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.batch([env.DB.prepare("DELETE FROM projects")]);
  });

  it("flags only the active entries anchored to a changed file, and the search result shows it", async () => {
    const project = await storage.createProject({ name: "Flag Core", key: "FLG" });
    const { bindings } = createVectors();
    const makefileEntry = await memoryStore.create(project.id, {
      kind: "command",
      title: "Makefile migrate target",
      body: "Run make migrate-local to apply pending migrations.",
      tags: ["make"],
      roleScope: "all",
      anchors: ["Makefile"],
    });
    const workerEntry = await memoryStore.create(project.id, {
      kind: "gotcha",
      title: "Worker route order",
      body: "Routes register before the middleware runs.",
      tags: ["worker"],
      roleScope: "all",
      anchors: ["apps/worker/src/routes"],
    });

    const flagged = await flagProjectMemoryForChangedPaths(
      { store: memoryStore, vectors: bindings },
      project.id,
      ["Makefile"],
    );

    expect(flagged.map((entry) => entry.id)).toEqual([makefileEntry.id]);
    expect((await memoryStore.get(project.id, makefileEntry.id))?.status).toBe("needs_verify");
    expect((await memoryStore.get(project.id, workerEntry.id))?.status).toBe("active");
    const search = await searchProjectMemory({ store: memoryStore }, project.id, { query: "migrate-local" });
    expect(search.entries).toContainEqual(expect.objectContaining({ id: makefileEntry.id, status: "needs_verify" }));
  });

  it("re-syncs the vector metadata of an already flagged entry when a later report touches its file", async () => {
    const project = await storage.createProject({ name: "Flag Resync", key: "FRS" });
    const { bindings, upsert } = createVectors();
    const entry = await memoryStore.create(project.id, {
      kind: "command",
      title: "Makefile check target",
      body: "Run make check before reporting.",
      tags: ["make"],
      roleScope: "all",
      anchors: ["Makefile"],
    });
    await flagProjectMemoryForChangedPaths({ store: memoryStore, vectors: bindings }, project.id, ["Makefile"]);
    upsert.mockClear();

    const resynced = await flagProjectMemoryForChangedPaths(
      { store: memoryStore, vectors: bindings },
      project.id,
      ["Makefile"],
    );

    expect(resynced.map((synced) => synced.id)).toEqual([entry.id]);
    expect(upsert).toHaveBeenCalledTimes(1);
    const lastBatch = upsert.mock.lastCall?.[0];
    expect(lastBatch).toHaveLength(1);
    expect(lastBatch?.[0]).toMatchObject({ id: entry.id, metadata: { status: "needs_verify" } });
  });
});
