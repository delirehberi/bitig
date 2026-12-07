import { describe, expect, it } from "vitest";
import {
  CreateProjectMemoryInputSchema,
  PROJECT_MEMORY_ALL_ROLES,
  PROJECT_MEMORY_BODY_MAX,
  PROJECT_MEMORY_RRF_K,
  ProjectMemoryContradictionSchema,
  ProjectMemorySearchInputSchema,
  ResolveProjectMemoryContradictionInputSchema,
  UpdateProjectMemoryInputSchema,
  type ProjectMemoryEntry,
} from "./project-memory";
import {
  buildProjectMemoryEmbeddingText,
  buildProjectMemorySnippet,
  buildProjectMemoryVectorMetadata,
  filterProjectMemoryEntries,
  matchesProjectMemoryPath,
  matchesProjectMemoryRoleScope,
  reciprocalRankFusion,
  toProjectMemorySearchSummary,
} from "./project-memory-search";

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
  anchors: ["packages/storage-d1/migrations/0045_tearful_cargill.sql"],
};

describe("project memory input", () => {
  it("applies the all-roles scope and empty lists when omitted", () => {
    const parsed = CreateProjectMemoryInputSchema.parse({
      kind: "convention",
      title: "Naming",
      body: "Use full names.",
    });
    expect(parsed).toMatchObject({ roleScope: PROJECT_MEMORY_ALL_ROLES, tags: [], anchors: [] });
  });

  it("rejects bodies over the limit and unknown kinds", () => {
    expect(
      CreateProjectMemoryInputSchema.safeParse({
        kind: "gotcha",
        title: "t",
        body: "x".repeat(PROJECT_MEMORY_BODY_MAX + 1),
      }).success,
    ).toBe(false);
    expect(CreateProjectMemoryInputSchema.safeParse({ kind: "opinion", title: "t", body: "b" }).success).toBe(false);
  });

  it("cannot set superseded through a plain update", () => {
    expect(UpdateProjectMemoryInputSchema.safeParse({ status: "superseded" }).success).toBe(false);
  });

  it("validates search input defaults and rejects blank queries", () => {
    expect(ProjectMemorySearchInputSchema.parse({ query: "  make deploy  " })).toEqual({
      query: "make deploy",
      limit: 10,
    });
    expect(ProjectMemorySearchInputSchema.safeParse({ query: "   " }).success).toBe(false);
    expect(ProjectMemorySearchInputSchema.safeParse({ query: "ok", limit: 0 }).success).toBe(false);
  });

  it("validates authoritative flag and contradiction payloads", () => {
    const contradiction = ProjectMemoryContradictionSchema.parse({
      proposedTitle: "Use Vitest 4",
      proposedBody: "Tests run with vitest 4.",
      reason: "Conflicts with older note mentioning Jest.",
      flaggedAt: "2026-12-07T01:00:00.000Z",
    });
    expect(contradiction.proposedTags).toEqual([]);
    expect(contradiction.proposedAnchors).toEqual([]);
    expect(UpdateProjectMemoryInputSchema.parse({ authoritative: true, contradiction })).toMatchObject({
      authoritative: true,
      contradiction,
    });
    expect(ResolveProjectMemoryContradictionInputSchema.parse({ action: "apply_proposed" })).toEqual({
      action: "apply_proposed",
    });
    expect(ResolveProjectMemoryContradictionInputSchema.safeParse({ action: "delete" }).success).toBe(false);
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

describe("reciprocalRankFusion", () => {
  it("boosts entries returned by both keyword and semantic lists", () => {
    const merged = reciprocalRankFusion([
      { source: "keyword", ids: ["a", "b", "c"] },
      { source: "semantic", ids: ["d", "b", "a"] },
    ]);

    expect(merged.map((item) => item.id)).toEqual(["a", "b", "d", "c"]);
    expect(merged[0]).toEqual({
      id: "a",
      score: 1 / (PROJECT_MEMORY_RRF_K + 1) + 1 / (PROJECT_MEMORY_RRF_K + 3),
      matchedBy: ["keyword", "semantic"],
    });
    expect(merged[1]?.matchedBy).toEqual(["keyword", "semantic"]);
    expect(merged[2]?.matchedBy).toEqual(["semantic"]);
    expect(merged[3]?.matchedBy).toEqual(["keyword"]);
  });

  it("deduplicates repeated IDs within a single list using their best rank", () => {
    const merged = reciprocalRankFusion([{ source: "keyword", ids: ["x", "x", "y"] }]);

    expect(merged).toEqual([
      { id: "x", score: 1 / (PROJECT_MEMORY_RRF_K + 1), matchedBy: ["keyword"] },
      { id: "y", score: 1 / (PROJECT_MEMORY_RRF_K + 3), matchedBy: ["keyword"] },
    ]);
  });
});

describe("project memory filtering", () => {
  const entries: ProjectMemoryEntry[] = [
    entry,
    {
      ...entry,
      id: "entry-2",
      kind: "command",
      title: "Run checks",
      body: "Use make check before opening a PR.",
      tags: ["ci", "workflow"],
      roleScope: PROJECT_MEMORY_ALL_ROLES,
      status: "active",
      anchors: ["Makefile"],
    },
    {
      ...entry,
      id: "entry-3",
      kind: "command",
      title: "Old deploy",
      body: "Deprecated deploy command.",
      tags: ["ci"],
      roleScope: PROJECT_MEMORY_ALL_ROLES,
      status: "superseded",
      supersededBy: "entry-2",
      anchors: ["Makefile"],
    },
    {
      ...entry,
      id: "entry-4",
      kind: "gotcha",
      title: "Ops secret rotation",
      body: "Rotate keys monthly.",
      tags: ["d1", "security"],
      roleScope: "devops-engineer",
      status: "active",
      anchors: ["apps/worker/wrangler.jsonc"],
    },
  ];

  it("excludes superseded entries while preserving active and needs_verify", () => {
    const filtered = filterProjectMemoryEntries(entries, {});
    expect(filtered.map((item) => [item.id, item.status])).toEqual([
      ["entry-1", "needs_verify"],
      ["entry-2", "active"],
      ["entry-4", "active"],
    ]);
  });

  it("applies kind, case-insensitive tags, role_scope, and anchor path filters", () => {
    expect(filterProjectMemoryEntries(entries, { kind: "command" }).map((item) => item.id)).toEqual(["entry-2"]);
    expect(filterProjectMemoryEntries(entries, { tags: ["D1", "migrations"] }).map((item) => item.id)).toEqual([
      "entry-1",
    ]);
    expect(filterProjectMemoryEntries(entries, { allowedRoleScopes: ["developer"] }).map((item) => item.id)).toEqual([
      "entry-1",
      "entry-2",
    ]);
    expect(filterProjectMemoryEntries(entries, { paths: ["packages/storage-d1"] }).map((item) => item.id)).toEqual([
      "entry-1",
    ]);
    expect(filterProjectMemoryEntries(entries, { paths: ["apps/worker/**"] }).map((item) => item.id)).toEqual([
      "entry-4",
    ]);
  });

  it("checks role scope visibility and path matching variants", () => {
    expect(matchesProjectMemoryRoleScope("all", ["code-reviewer"])).toBe(true);
    expect(matchesProjectMemoryRoleScope("code-reviewer", ["code-reviewer"])).toBe(true);
    expect(matchesProjectMemoryRoleScope("devops-engineer", ["code-reviewer"])).toBe(false);
    expect(matchesProjectMemoryRoleScope("devops-engineer", undefined)).toBe(true);

    expect(matchesProjectMemoryPath("apps/worker/src/index.ts", "apps/worker/src")).toBe(true);
    expect(matchesProjectMemoryPath("apps/worker/src", "apps/worker/src/index.ts")).toBe(true);
    expect(matchesProjectMemoryPath("apps/worker/src/index.ts", "apps/worker/**/*.ts")).toBe(true);
    expect(matchesProjectMemoryPath("apps/web/src/App.tsx", "apps/worker/**")).toBe(false);
  });

  it("builds bounded snippets for MCP summaries without truncating short entries", () => {
    expect(buildProjectMemorySnippet("short body", 20)).toEqual({
      snippet: "short body",
      bodyTruncated: false,
    });
    expect(buildProjectMemorySnippet("1234567890", 6)).toEqual({
      snippet: "12345…",
      bodyTruncated: true,
    });

    const summary = toProjectMemorySearchSummary({
      ...entry,
      score: 0.03,
      matchedBy: ["keyword", "semantic"],
    });
    expect(summary).toMatchObject({
      id: "entry-1",
      status: "needs_verify",
      snippet: entry.body,
      bodyTruncated: false,
      score: 0.03,
      matchedBy: ["keyword", "semantic"],
    });
  });
});
