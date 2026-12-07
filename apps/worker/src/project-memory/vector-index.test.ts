import { describe, expect, it, vi } from "vitest";
import type { ProjectMemoryEntry } from "@bitig/core";
import {
  PROJECT_MEMORY_EMBEDDING_DIMENSIONS,
  PROJECT_MEMORY_EMBEDDING_MODEL,
  deleteProjectMemoryVector,
  searchProjectMemoryIds,
  upsertProjectMemoryVector,
} from "./vector-index";

const vector = Array.from({ length: PROJECT_MEMORY_EMBEDDING_DIMENSIONS }, () => 0.5);

const entry: ProjectMemoryEntry = {
  id: "entry-1",
  projectId: "project-a",
  kind: "architecture",
  title: "Worker entry",
  body: "Routes are mounted in index.ts.",
  tags: ["hono"],
  roleScope: "all",
  status: "active",
  sourceTaskId: null,
  sourceRoleId: null,
  sourceCommit: null,
  supersededBy: null,
  verifiedAt: null,
  updatedAt: "2026-12-07T00:00:00.000Z",
  anchors: [],
};

function fakeBindings() {
  const run = vi.fn(() => Promise.resolve({ data: [vector] }));
  const upsert = vi.fn(() => Promise.resolve({ count: 1, ids: [] }));
  const deleteByIds = vi.fn(() => Promise.resolve({ count: 1, ids: [] }));
  const query = vi.fn(() => Promise.resolve({ count: 1, matches: [{ id: "entry-1", score: 0.9 }] }));
  return {
    run,
    upsert,
    deleteByIds,
    query,
    bindings: {
      ai: { run },
      index: { upsert, deleteByIds, query },
    } as unknown as Parameters<typeof upsertProjectMemoryVector>[0],
  };
}

describe("project memory vectors", () => {
  it("embeds the entry and upserts it into the project namespace with filter metadata only", async () => {
    const fake = fakeBindings();
    await upsertProjectMemoryVector(fake.bindings, entry);

    expect(fake.run).toHaveBeenCalledWith(PROJECT_MEMORY_EMBEDDING_MODEL, {
      text: [expect.stringContaining("Worker entry")],
    });
    expect(fake.upsert).toHaveBeenCalledWith([
      {
        id: "entry-1",
        namespace: "project-a",
        values: vector,
        metadata: { entry_id: "entry-1", kind: "architecture", status: "active", role_scope: "all" },
      },
    ]);
  });

  it("filters search to live entries in the project namespace", async () => {
    const fake = fakeBindings();
    const ids = await searchProjectMemoryIds(
      fake.bindings,
      "project-a",
      { query: "how are routes wired", topK: 5 },
      {
        kind: "architecture",
      },
    );

    expect(ids).toEqual(["entry-1"]);
    expect(fake.query).toHaveBeenCalledWith(
      vector,
      expect.objectContaining({
        topK: 5,
        namespace: "project-a",
        filter: {
          status: { $ne: "superseded" },
          kind: { $eq: "architecture" },
        },
      }),
    );
  });

  it("limits role-scoped search to that role and entries for all roles", async () => {
    const fake = fakeBindings();
    await searchProjectMemoryIds(fake.bindings, "project-a", { query: "deploy", topK: 5 }, { roleScope: "developer" });

    expect(fake.query).toHaveBeenCalledWith(
      vector,
      expect.objectContaining({
        filter: {
          status: { $ne: "superseded" },
          role_scope: { $in: ["developer", "all"] },
        },
      }),
    );
  });

  it("supports multiple role scope identifiers alongside all-roles", async () => {
    const fake = fakeBindings();
    await searchProjectMemoryIds(
      fake.bindings,
      "project-a",
      { query: "deploy", topK: 5 },
      {
        roleScope: ["code-reviewer", "01a30000-0000-7000-8000-000000000003"],
      },
    );

    expect(fake.query).toHaveBeenCalledWith(
      vector,
      expect.objectContaining({
        filter: {
          status: { $ne: "superseded" },
          role_scope: { $in: ["code-reviewer", "01a30000-0000-7000-8000-000000000003", "all"] },
        },
      }),
    );
  });

  it("deletes the vector by entry ID", async () => {
    const fake = fakeBindings();
    await deleteProjectMemoryVector(fake.bindings, "entry-1");

    expect(fake.deleteByIds).toHaveBeenCalledWith(["entry-1"]);
  });
});
