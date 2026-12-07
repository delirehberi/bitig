import { describe, expect, it } from "vitest";
import { testAiRouterEndpoint } from "../src/t3/router";
import {
  CF_BASE,
  CLEF_MODEL,
  TOKEN,
  LEVELS,
  TASK,
  EFFORTS_BY_LEVEL,
  clefAnswer,
  jsonResponse,
  makeRouter,
} from "./helpers/router-clef";

describe("Clef router style (#BIT-210)", () => {
  describe("HttpRunProfileRouter with cloudflare-clef", () => {
    it("posts { model, state, questions } and returns the suggestion", async () => {
      const calls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
      const router = makeRouter(async (input, init) => {
        const req = input instanceof Request ? input : new Request(input, init);
        calls.push({
          url: req.url,
          auth: req.headers.get("Authorization"),
          body: JSON.parse(await req.text()) as Record<string, unknown>,
        });
        return jsonResponse({ success: true, result: clefAnswer({ effort: "high" }), errors: [] });
      });

      const outcome = await router.suggest(TASK, { levels: LEVELS, effortValuesByLevel: EFFORTS_BY_LEVEL });
      expect(outcome).toMatchObject({
        ok: true,
        suggestion: { level: "standard", effort: "high", touches: [], parallelSafe: false },
      });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(`${CF_BASE}/${CLEF_MODEL}`);
      expect(calls[0]?.auth).toBe(`Bearer ${TOKEN}`);
      expect(Object.keys(calls[0]?.body ?? {}).sort()).toEqual(["model", "questions", "state"]);
      expect(calls[0]?.body.model).toBe("clef");
    });

    it("rejects a model that is not clef without calling the endpoint", async () => {
      let called = false;
      const router = makeRouter(() => {
        called = true;
        return Promise.resolve(jsonResponse({}));
      }, "@cf/meta/llama-3.1-8b-instruct");
      expect(await router.suggest(TASK, { levels: LEVELS })).toEqual({
        ok: false,
        failure: { reason: "invalid_endpoint" },
      });
      expect(called).toBe(false);
    });

    it("needs at least two levels", async () => {
      const first = LEVELS[0];
      const router = makeRouter(() => Promise.resolve(jsonResponse({})));
      expect(await router.suggest(TASK, { levels: first ? [first] : [] })).toEqual({
        ok: false,
        failure: { reason: "no_run_levels" },
      });
    });

    it("reports HTTP errors with a truncated, token-redacted detail for logs", async () => {
      const longBody = `AiError: Bad input ${TOKEN} ${"x".repeat(1000)}`;
      const router = makeRouter(() => Promise.resolve(new Response(longBody, { status: 400 })));
      const outcome = await router.suggest(TASK, { levels: LEVELS });
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.failure.reason).toBe("http_error");
      if (outcome.failure.reason !== "http_error") return;
      expect(outcome.failure.status).toBe(400);
      expect(outcome.failure.detail).toContain("AiError: Bad input [REDACTED]");
      expect(outcome.failure.detail).not.toContain(TOKEN);
      expect(outcome.failure.detail?.length).toBeLessThanOrEqual(300);
    });

    it("omits the detail when the error body is empty", async () => {
      const router = makeRouter(() => Promise.resolve(new Response("", { status: 502 })));
      expect(await router.suggest(TASK, { levels: LEVELS })).toEqual({
        ok: false,
        failure: { reason: "http_error", status: 502 },
      });
    });

    it("reports a non-JSON success body as a bad response shape", async () => {
      const router = makeRouter(() => Promise.resolve(new Response("not json", { status: 200 })));
      expect(await router.suggest(TASK, { levels: LEVELS })).toEqual({
        ok: false,
        failure: { reason: "bad_response_shape" },
      });
    });
  });

  describe("testAiRouterEndpoint with cloudflare-clef", () => {
    it("succeeds against a Clef response even when its confidence is low", async () => {
      const result = await testAiRouterEndpoint({
        baseUrl: CF_BASE,
        model: CLEF_MODEL,
        apiToken: TOKEN,
        apiStyle: "cloudflare-clef",
        levels: LEVELS,
        effortValuesByLevel: EFFORTS_BY_LEVEL,
        fetchFn: () => Promise.resolve(jsonResponse({ success: true, result: clefAnswer({ confidence: 0.2 }) })),
      });
      expect(result.ok).toBe(true);
      expect(result.suggestion?.level).toBe("standard");
    });

    it("surfaces the endpoint's HTTP error without leaking the token", async () => {
      const result = await testAiRouterEndpoint({
        baseUrl: CF_BASE,
        model: CLEF_MODEL,
        apiToken: TOKEN,
        apiStyle: "cloudflare-clef",
        levels: LEVELS,
        fetchFn: () => Promise.resolve(new Response(`bad input ${TOKEN}`, { status: 400 })),
      });
      expect(result).toMatchObject({ ok: false, status: 400 });
      expect(result.error).toContain("HTTP 400");
      expect(result.error).not.toContain(TOKEN);
    });

    it("explains a model that is not clef", async () => {
      const result = await testAiRouterEndpoint({
        baseUrl: CF_BASE,
        model: "@cf/meta/llama-3.1-8b-instruct",
        apiToken: TOKEN,
        apiStyle: "cloudflare-clef",
        levels: LEVELS,
        fetchFn: () => Promise.resolve(jsonResponse({})),
      });
      expect(result.ok).toBe(false);
      expect(result.error).toContain("@cf/cloudflare/clef");
    });
  });
});
