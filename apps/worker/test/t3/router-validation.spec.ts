import { beforeEach, describe, expect, it } from "vitest";
import { HttpRunProfileRouter, buildAiRouterEndpointUrl, buildRouterRequest, isPrivateOrLoopbackHost, validateAiRouterBaseUrl } from "../../src/t3/router";
import { createMultiHostContext } from "./helpers/multi-host";

describe("AI router validation (#BIT-151)", () => {
  beforeEach(async () => {
    await createMultiHostContext();
  });

  it("validates AI router URLs and models, builds dynamic level rubrics without model names or comments/attachments, and supports cloudflare-run and openai styles (#BIT-187)", async () => {
    // 1. URL validation & SSRF protection
    expect(
      validateAiRouterBaseUrl(
        "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run/",
      ),
    ).toBe(
      "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run",
    );
    expect(
      buildAiRouterEndpointUrl(
        "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run",
        "@cf/cloudflare/clef",
        "cloudflare-run",
      ),
    ).toBe(
      "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run/@cf/cloudflare/clef",
    );
    expect(
      buildAiRouterEndpointUrl(
        "https://gateway.ai.cloudflare.com/v1/acc/gw/compat",
        "@cf/cloudflare/clef",
        "openai",
      ),
    ).toBe("https://gateway.ai.cloudflare.com/v1/acc/gw/compat/chat/completions");

    for (const badHost of [
      "localhost",
      "api.localhost",
      "service.local",
      "db.internal",
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.10",
      "169.254.169.254",
      "0.0.0.0",
      "[::1]",
      "[fe80::1]",
      "[fd00::1]",
      "singlelabel",
    ]) {
      expect(isPrivateOrLoopbackHost(badHost)).toBe(true);
      expect(() => validateAiRouterBaseUrl(`https://${badHost}/ai/run`)).toThrow();
    }
    expect(() => validateAiRouterBaseUrl("http://api.cloudflare.com/ai/run")).toThrow();
    expect(() => validateAiRouterBaseUrl("https://user:pass@api.cloudflare.com/ai/run")).toThrow();
    expect(() => validateAiRouterBaseUrl("https://api.cloudflare.com/ai/run?foo=bar")).toThrow();

    // 2. Rubric & JSON schema dynamically reflect custom levels and effort options, and never mention mapped models
    const customLevels = [
      {
        key: "nano",
        label: "Nano",
        description: "One-line typo and copy fixes",
        order: 0,
        selection: {
          providerInstanceId: "prov-codex",
          model: "gpt-6-sol",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
      },
      {
        key: "architect",
        label: "Architect",
        description: "Multi-package architectural changes",
        order: 1,
        selection: {
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "high" }],
        },
      },
    ];

    const built = buildRouterRequest(
      {
        title: "Fix typo in README",
        description: "Correct spelling of organisation in README.md",
        checklist: [{ text: "Fix spelling", done: false }],
        labels: ["docs"],
      },
      {
        levels: customLevels,
        effortValuesByLevel: {
          nano: ["low", "medium"],
          architect: ["medium", "high"],
        },
        serialPaths: ["packages/storage-d1/migrations/**"],
        repoMap: ["apps/worker", "packages/core"],
      },
    );
    if (!built) {
      throw new Error("Expected built router request");
    }
    const sysPrompt = built.messages[0].content;
    expect(sysPrompt).toContain('1. "nano" — Nano: One-line typo and copy fixes');
    expect(sysPrompt).toContain('2. "architect" — Architect: Multi-package architectural changes');
    // Never names a model in the rubric or user payload
    expect(sysPrompt).not.toContain("gpt-6-sol");
    expect(sysPrompt).not.toContain("claude-opus-4-7");
    expect(built.messages[1].content).not.toContain("gpt-6-sol");
    expect(built.messages[1].content).not.toContain("claude-opus-4-7");
    expect((built.jsonSchema.properties.level as { enum: string[] }).enum).toEqual([
      "nano",
      "architect",
    ]);

    // 3. Direct HttpRunProfileRouter test for both cloudflare-run and openai styles, plus rejection of invalid keys/efforts/low confidence
    const capturedCalls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
    const cfRouter = new HttpRunProfileRouter({
      baseUrl:
        "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run",
      model: "@cf/cloudflare/clef",
      apiToken: "cf-secret-token-9876",
      apiStyle: "cloudflare-run",
      fetchFn: async (input, init) => {
        const req = input instanceof Request ? input : new Request(input, init);
        capturedCalls.push({
          url: req.url,
          auth: req.headers.get("Authorization"),
          body: JSON.parse(await req.text()) as Record<string, unknown>,
        });
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              response: {
                level: "nano",
                effort: "low",
                touches: ["./README.md"],
                parallelSafe: true,
                reason: "Simple documentation fix in README.",
                confidence: 0.94,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const cfSuggestion = await cfRouter.suggest(
      { title: "Fix typo in README", description: "Update README.md" },
      {
        levels: customLevels,
        effortValuesByLevel: { nano: ["low", "medium"], architect: ["medium", "high"] },
      },
    );
    expect(cfSuggestion).toEqual({
      ok: true,
      suggestion: {
        level: "nano",
        effort: "low",
        touches: ["README.md"],
        parallelSafe: true,
        reason: "Simple documentation fix in README.",
        confidence: 0.94,
      },
    });
    expect(capturedCalls).toHaveLength(1);
    expect(capturedCalls[0]?.url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run/@cf/cloudflare/clef",
    );
    expect(capturedCalls[0]?.auth).toBe("Bearer cf-secret-token-9876");

    // OpenAI /chat/completions style
    const openAiCalls: { url: string; body: Record<string, unknown> }[] = [];
    const openAiRouter = new HttpRunProfileRouter({
      baseUrl: "https://gateway.ai.cloudflare.com/v1/acc/gw/compat",
      model: "@cf/cloudflare/clef",
      apiToken: "oa-secret-token-1234",
      apiStyle: "openai",
      fetchFn: async (input, init) => {
        const req = input instanceof Request ? input : new Request(input, init);
        openAiCalls.push({
          url: req.url,
          body: JSON.parse(await req.text()) as Record<string, unknown>,
        });
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    level: "architect",
                    effort: "high",
                    touches: ["packages/core/**", "apps/worker/**"],
                    parallelSafe: false,
                    reason: "Cross-package domain and worker changes.",
                    confidence: 0.88,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const oaSuggestion = await openAiRouter.suggest(
      { title: "Refactor domain and worker", description: "Cross-cutting" },
      {
        levels: customLevels,
        effortValuesByLevel: { nano: ["low", "medium"], architect: ["medium", "high"] },
      },
    );
    expect(oaSuggestion).toEqual({
      ok: true,
      suggestion: {
        level: "architect",
        effort: "high",
        touches: ["packages/core/**", "apps/worker/**"],
        parallelSafe: false,
        reason: "Cross-package domain and worker changes.",
        confidence: 0.88,
      },
    });
    expect(openAiCalls).toHaveLength(1);
    expect(openAiCalls[0]?.url).toBe(
      "https://gateway.ai.cloudflare.com/v1/acc/gw/compat/chat/completions",
    );
    expect(openAiCalls[0]?.body.model).toBe("@cf/cloudflare/clef");

    // Rejects unknown level key, effort not supported by that level, or low confidence
    for (const { payload: badPayload, failure } of [
      {
        payload: {
          level: "cheap", // not in [nano, architect]
          touches: ["README.md"],
          parallelSafe: true,
          reason: "Wrong level key",
          confidence: 0.9,
        },
        failure: { reason: "validation_failed", field: "level" },
      },
      {
        payload: {
          level: "nano",
          effort: "high", // nano only offers [low, medium]
          touches: ["README.md"],
          parallelSafe: true,
          reason: "Unsupported effort for nano",
          confidence: 0.9,
        },
        failure: { reason: "validation_failed", field: "effort" },
      },
      {
        payload: {
          level: "nano",
          touches: ["README.md"],
          parallelSafe: true,
          reason: "Low confidence",
          confidence: 0.2,
        },
        failure: { reason: "low_confidence", confidence: 0.2 },
      },
    ]) {
      const badRouter = new HttpRunProfileRouter({
        baseUrl: "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run",
        model: "@cf/cloudflare/clef",
        apiToken: "token",
        fetchFn: () =>
          Promise.resolve(
            new Response(JSON.stringify({ success: true, result: { response: badPayload } }), {
              status: 200,
            }),
          ),
      });
      expect(
        await badRouter.suggest(
          { title: "Test" },
          {
            levels: customLevels,
            effortValuesByLevel: { nano: ["low", "medium"], architect: ["medium", "high"] },
          },
        ),
      ).toEqual({ ok: false, failure });
    }
  });
});
