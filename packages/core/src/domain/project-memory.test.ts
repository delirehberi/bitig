import { describe, expect, it } from "vitest";
import {
  CreateProjectMemoryInputSchema,
  PROJECT_MEMORY_ALL_ROLES,
  PROJECT_MEMORY_BODY_MAX,
  UpdateProjectMemoryInputSchema,
  buildProjectMemoryEmbeddingText,
  buildProjectMemoryVectorMetadata,
  type ProjectMemoryEntry,
} from "./project-memory";

const entry: ProjectMemoryEntry = {
  id: "entry-1",
  projectId: "project-1",
  kind: "gotcha",
  title: "Migrations run in order",
  body: "Wrangler applies SQL files by name; never rename applied migrations.",
  tags: ["d1", "migrations"],
  roleScope: "developer",
  status: "needs_verify",
  sourceTaskId: null,
  sourceRoleId: null,
  sourceCommit: null,
  supersededBy: null,
  verifiedAt: null,
  updatedAt: "2026-12-07T00:00:00.000Z",
  anchors: [],
};

describe("project memory input", () => {
  it("applies the all-roles scope and empty lists when omitted", () => {
    const parsed = CreateProjectMemoryInputSchema.parse({ kind: "convention", title: "Naming", body: "Use full names." });
    expect(parsed).toMatchObject({ roleScope: PROJECT_MEMORY_ALL_ROLES, tags: [], anchors: [] });
  });

  it("rejects bodies over the limit and unknown kinds", () => {
    expect(CreateProjectMemoryInputSchema.safeParse({ kind: "gotcha", title: "t", body: "x".repeat(PROJECT_MEMORY_BODY_MAX + 1) }).success).toBe(false);
    expect(CreateProjectMemoryInputSchema.safeParse({ kind: "opinion", title: "t", body: "b" }).success).toBe(false);
  });

  it("cannot set superseded through a plain update", () => {
    expect(UpdateProjectMemoryInputSchema.safeParse({ status: "superseded" }).success).toBe(false);
  });
});

describe("project memory vectors", () => {
  it("keeps only the entry id and filter fields in vector metadata", () => {
    expect(buildProjectMemoryVectorMetadata(entry)).toEqual({
      entry_id: "entry-1",
      kind: "gotcha",
      status: "needs_verify",
      role_scope: "developer",
    });
  });

  it("embeds the title, body and tags", () => {
    expect(buildProjectMemoryEmbeddingText(entry)).toBe(
      "Migrations run in order\nWrangler applies SQL files by name; never rename applied migrations.\nd1 migrations",
    );
  });
});
