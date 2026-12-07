import { describe, expect, it } from "vitest";
import {
  PROJECT_BRIEF_CHAR_MAX,
  clampProjectBrief,
  isProjectBriefStale,
  selectBriefSourceEntries,
} from "./project-brief";
import type { ProjectMemoryEntry } from "./project-memory";

function entry(overrides: Partial<ProjectMemoryEntry>): ProjectMemoryEntry {
  return {
    id: "entry-1",
    projectId: "project-1",
    kind: "architecture",
    title: "Stack",
    body: "Hono on Workers.",
    tags: [],
    roleScope: "all",
    status: "active",
    sourceTaskId: null,
    sourceRoleId: null,
    sourceCommit: null,
    supersededBy: null,
    verifiedAt: null,
    updatedAt: "2026-12-07T00:00:00.000Z",
    anchors: [],
    ...overrides,
  };
}

describe("selectBriefSourceEntries", () => {
  it("leaves out entries that are not active", () => {
    const selected = selectBriefSourceEntries([
      entry({ id: "live" }),
      entry({ id: "retired", status: "superseded" }),
    ]);
    expect(selected.map((item) => item.id)).toEqual(["live"]);
  });

  it("puts architecture before commands before gotchas", () => {
    const selected = selectBriefSourceEntries([
      entry({ id: "gotcha", kind: "gotcha" }),
      entry({ id: "command", kind: "command" }),
      entry({ id: "architecture", kind: "architecture" }),
    ]);
    expect(selected.map((item) => item.id)).toEqual(["architecture", "command", "gotcha"]);
  });

  it("cuts the entry that crosses the budget and drops the ones after it", () => {
    const selected = selectBriefSourceEntries(
      [
        entry({ id: "first", kind: "architecture", body: "aaaa" }),
        entry({ id: "second", kind: "command", body: "bbbbbbbb" }),
        entry({ id: "third", kind: "gotcha", body: "cccc" }),
      ],
      6,
    );
    expect(selected.map((item) => [item.id, item.body])).toEqual([
      ["first", "aaaa"],
      ["second", "bb"],
    ]);
  });
});

describe("clampProjectBrief", () => {
  it("keeps a brief under the cap untouched apart from surrounding whitespace", () => {
    expect(clampProjectBrief("  Short brief.  ")).toBe("Short brief.");
  });

  it("cuts an oversized brief to the cap with an ellipsis", () => {
    const clamped = clampProjectBrief("x".repeat(PROJECT_BRIEF_CHAR_MAX + 50));
    expect(clamped.length).toBe(PROJECT_BRIEF_CHAR_MAX);
    expect(clamped.endsWith("…")).toBe(true);
  });
});

describe("isProjectBriefStale", () => {
  it("is stale when no brief has been generated", () => {
    expect(isProjectBriefStale(null, null)).toBe(true);
  });

  it("is stale when memory changed after the brief was generated", () => {
    expect(isProjectBriefStale(2_000, 1_000)).toBe(true);
  });

  it("is fresh when the brief was generated at or after the last memory change", () => {
    expect(isProjectBriefStale(1_000, 1_000)).toBe(false);
    expect(isProjectBriefStale(null, 1_000)).toBe(false);
  });
});
