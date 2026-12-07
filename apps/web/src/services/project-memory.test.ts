import type { ProjectMemoryEntry } from "@bitig/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createProjectMemory,
  deleteProjectMemory,
  listProjectMemory,
  resolveProjectMemoryContradiction,
  searchProjectMemory,
  updateProjectMemory,
  verifyProjectMemory,
} from "./project-memory";

const PROJECT_ID = "01940000-0000-7000-8000-000000000001";
const ENTRY: ProjectMemoryEntry = {
  id: "mem-1",
  projectId: PROJECT_ID,
  kind: "convention",
  title: "Use design tokens",
  body: "Always reference CSS tokens.",
  tags: ["ui"],
  roleScope: "all",
  status: "active",
  sourceTaskId: "task-1",
  sourceRoleId: "developer",
  sourceCommit: "9c359c4",
  supersededBy: null,
  verifiedAt: null,
  updatedAt: "2026-12-07T00:00:00.000Z",
  anchors: ["apps/web/src/styles/tokens.css"],
  authoritative: true,
  contradiction: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("project-memory REST service (#BIT-234)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists project memory entries with taskCodes", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ entries: [ENTRY], taskCodes: { "task-1": "BIT-230" } }));

    const result = await listProjectMemory(PROJECT_ID, { status: "active", tag: "ui" });

    expect(result).toEqual({ entries: [ENTRY], taskCodes: { "task-1": "BIT-230" } });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/projects/${PROJECT_ID}/memory?status=active&tag=ui`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("uses the dedicated /memory/search endpoint when available", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        entries: [{ ...ENTRY, score: 0.032, matchedBy: ["keyword", "semantic"] }],
      }),
    );

    const result = await searchProjectMemory(PROJECT_ID, { q: "design tokens" });

    expect(result).toEqual({ entries: [ENTRY], taskCodes: {}, usedSearchEndpoint: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/projects/${PROJECT_ID}/memory/search?q=design+tokens`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("falls back to GET /memory?q=... when /memory/search returns 404", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404))
      .mockResolvedValueOnce(jsonResponse({ entries: [ENTRY], taskCodes: { "task-1": "BIT-230" } }));

    const result = await searchProjectMemory(PROJECT_ID, { q: "tokens" });

    expect(result).toEqual({
      entries: [ENTRY],
      taskCodes: { "task-1": "BIT-230" },
      usedSearchEndpoint: false,
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `/api/projects/${PROJECT_ID}/memory/search?q=tokens`,
      expect.anything(),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(2, `/api/projects/${PROJECT_ID}/memory?q=tokens`, expect.anything());
  });

  it("supports create, update, verify, resolve contradiction, and delete", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ entry: ENTRY }, 201))
      .mockResolvedValueOnce(jsonResponse({ entry: { ...ENTRY, title: "Updated" } }))
      .mockResolvedValueOnce(jsonResponse({ entry: { ...ENTRY, verifiedAt: "2026-12-07T01:00:00.000Z" } }))
      .mockResolvedValueOnce(jsonResponse({ entry: ENTRY, superseded: null }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    expect(
      await createProjectMemory(PROJECT_ID, {
        kind: "convention",
        title: "Use design tokens",
        body: "Always reference CSS tokens.",
      }),
    ).toEqual(ENTRY);
    expect((await updateProjectMemory(PROJECT_ID, ENTRY.id, { title: "Updated" })).title).toBe("Updated");
    expect((await verifyProjectMemory(PROJECT_ID, ENTRY.id)).verifiedAt).toBe("2026-12-07T01:00:00.000Z");
    expect(await resolveProjectMemoryContradiction(PROJECT_ID, ENTRY.id, { action: "keep_existing" })).toEqual({
      entry: ENTRY,
      superseded: null,
    });
    await deleteProjectMemory(PROJECT_ID, ENTRY.id);

    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});
