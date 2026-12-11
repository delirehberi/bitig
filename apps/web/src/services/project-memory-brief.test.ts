import { afterEach, describe, expect, it, vi } from "vitest";
import { getProjectBrief, saveProjectBrief, unpinProjectBrief } from "./project-memory";

const PROJECT_ID = "01940000-0000-7000-8000-000000000001";
const BRIEF_PATH = `/api/projects/${PROJECT_ID}/brief`;
const GENERATED_AT = "2026-12-07T00:00:00.000Z";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("project brief REST service (#BIT-403)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null when the project has no brief yet", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ brief: null }));

    expect(await getProjectBrief(PROJECT_ID)).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(BRIEF_PATH, expect.objectContaining({ method: "GET" }));
  });

  it("returns an auto-generated brief with its stale flag", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ brief: { body: "Use Hono.", pinned: false, generatedAt: GENERATED_AT, stale: true } }),
    );

    expect(await getProjectBrief(PROJECT_ID)).toEqual({
      body: "Use Hono.",
      pinned: false,
      generatedAt: GENERATED_AT,
      stale: true,
    });
  });

  it("rejects a malformed brief payload instead of rendering it", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ brief: { body: 42 } }));

    await expect(getProjectBrief(PROJECT_ID)).rejects.toThrow();
  });

  it("pins an edited brief with a PUT carrying the body", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ brief: { body: "Edited.", pinned: true } }));

    await saveProjectBrief(PROJECT_ID, "Edited.");

    expect(fetchMock).toHaveBeenCalledWith(
      BRIEF_PATH,
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ body: "Edited." }) }),
    );
  });

  it("surfaces the server rejection when pinning fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ error: "forbidden", message: "A human editor must edit the project brief" }, 403),
    );

    await expect(saveProjectBrief(PROJECT_ID, "Edited.")).rejects.toThrow();
  });

  it("unpins the brief with a DELETE that accepts an empty 204 response", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(unpinProjectBrief(PROJECT_ID)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(BRIEF_PATH, expect.objectContaining({ method: "DELETE" }));
  });
});
