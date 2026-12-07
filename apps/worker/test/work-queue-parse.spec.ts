import { describe, expect, it, vi } from "vitest";
import { parseWorkQueuePromptWithFallback } from "../src/work-queue/parse-fallback";
import { API_TOKEN, BASE_URL, MODEL, PROJECTS, READY_CONFIG, READY, jsonResponse, runWrapper, stubFetch } from "./helpers/work-queue-parse";

describe("parseWorkQueuePromptWithFallback", () => {
  it("preserves deterministic exclusions against model suggestions", async () => {
    const fetchFn = stubFetch(() => runWrapper({ codes: ["BIT-2", "BIT-3"], ranges: [] }));
    const result = await parseWorkQueuePromptWithFallback({
      text: "BIT-1 except BIT-2 and the fixes",
      projects: PROJECTS,
      router: READY,
      fetchFn,
    });

    expect(result.items.map((item) => `${item.key}-${String(item.number)}`)).toEqual(["BIT-1", "BIT-3"]);
  });

  it("merges validated model codes and ranges after the deterministic result", async () => {
    const fetchFn = stubFetch(() =>
      runWrapper({ codes: ["BIT-7"], ranges: [{ key: "BIT", from: 20, to: 22 }] }),
    );

    const result = await parseWorkQueuePromptWithFallback({
      text: "the bitig ones, plus BIT-1",
      projects: PROJECTS,
      router: READY,
      fetchFn,
    });

    expect(result.fallback).toBe("applied");
    expect(result.items.map((item) => `${item.key}-${String(item.number)}`)).toEqual([
      "BIT-1",
      "BIT-7",
      "BIT-20",
      "BIT-21",
      "BIT-22",
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE_URL}/${MODEL}`);
    expect(init?.headers).toEqual({
      Authorization: `Bearer ${API_TOKEN}`,
      "Content-Type": "application/json",
    });
    expect(typeof init?.body).toBe("string");
    const sent = JSON.parse(init?.body as string) as { messages: { content: string }[] };
    expect(sent.messages[1]?.content).toContain('"key":"BIT"');
    expect(sent.messages[1]?.content).toContain('"name":"Website"');
  });

  it("does not call the router when the deterministic parser is complete", async () => {
    const fetchFn = stubFetch(() => runWrapper({ codes: [], ranges: [] }));

    const result = await parseWorkQueuePromptWithFallback({
      text: "BIT-1 to BIT-3",
      projects: PROJECTS,
      router: READY,
      fetchFn,
    });

    expect(result.fallback).toBe("not_needed");
    expect(result.items).toHaveLength(3);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("does not call the router for an empty prompt", async () => {
    const fetchFn = stubFetch(() => runWrapper({ codes: [], ranges: [] }));

    const result = await parseWorkQueuePromptWithFallback({
      text: "   ",
      projects: PROJECTS,
      router: READY,
      fetchFn,
    });

    expect(result.fallback).toBe("not_needed");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("calls the router when unparsed words remain", async () => {
    const fetchFn = stubFetch(() => runWrapper({ codes: ["WEB-4"], ranges: [] }));

    const result = await parseWorkQueuePromptWithFallback({
      text: "BIT-1 and the homepage fix",
      projects: PROJECTS,
      router: READY,
      fetchFn,
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result.items.map((item) => `${item.key}-${String(item.number)}`)).toEqual(["BIT-1", "WEB-4"]);
    expect(result.unparsed).toEqual(["homepage", "fix"]);
  });

  it("returns the deterministic result with a warning on invalid JSON in the response body", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response("<html>gateway</html>", { status: 200 })));

    const result = await parseWorkQueuePromptWithFallback({
      text: "BIT-1 and the fix",
      projects: PROJECTS,
      router: READY,
      fetchFn,
    });

    expect(result.fallback).toBe("failed");
    expect(result.items.map((item) => `${item.key}-${String(item.number)}`)).toEqual(["BIT-1"]);
    expect(result.warnings).toContain(
      "AI parse fallback failed (invalid_json); showing the deterministic result.",
    );
  });

  it("returns the deterministic result when the model content is not valid JSON", async () => {
    const fetchFn = stubFetch(() => jsonResponse({ choices: [{ message: { content: "not json at all" } }] }));

    const result = await parseWorkQueuePromptWithFallback({
      text: "BIT-1 and the fix",
      projects: PROJECTS,
      router: { status: "ready", config: { ...READY_CONFIG, apiStyle: "openai-chat" } },
      fetchFn,
    });

    expect(result.fallback).toBe("failed");
    expect(result.warnings.at(-1)).toBe(
      "AI parse fallback failed (invalid_json); showing the deterministic result.",
    );
  });

  it("rejects a payload that does not match the response schema", async () => {
    const fetchFn = stubFetch(() => runWrapper({ codes: "BIT-2", ranges: [] }));

    const result = await parseWorkQueuePromptWithFallback({
      text: "BIT-1 and the fix",
      projects: PROJECTS,
      router: READY,
      fetchFn,
    });

    expect(result.fallback).toBe("failed");
    expect(result.items.map((item) => `${item.key}-${String(item.number)}`)).toEqual(["BIT-1"]);
    expect(result.warnings.at(-1)).toBe(
      "AI parse fallback failed (invalid_shape); showing the deterministic result.",
    );
  });

  it("rejects a code that does not match the strict code format", async () => {
    const fetchFn = stubFetch(() => runWrapper({ codes: ["BIT-1; DROP"], ranges: [] }));

    const result = await parseWorkQueuePromptWithFallback({
      text: "the fix",
      projects: PROJECTS,
      router: READY,
      fetchFn,
    });

    expect(result.fallback).toBe("failed");
    expect(result.items).toEqual([]);
  });
});
