import type { RunLevel } from "@bitig/core";
import { describe, expect, it, vi } from "vitest";
import {
  MODEL_LEVEL_ROUTER_MAX_MODELS,
  prepareModelLevelRequest,
  type ModelLevelRouterModel,
} from "./model-level-router";
import { HttpRunProfileRouter } from "./router";

const LEVELS: RunLevel[] = [
  { key: "strong", label: "Strong", description: "Hard work", order: 2 },
  { key: "cheap", label: "Cheap", description: "Small edits", order: 0 },
  { key: "standard", label: "Standard", description: "Everyday work", order: 1 },
];
const MODELS: ModelLevelRouterModel[] = [
  { providerInstanceId: "antigravity", model: "gemini-4-hydrogen", efforts: ["low", "high"] },
  { providerInstanceId: "codex", model: "gpt-6.1-sol", label: "GPT 6.1 Sol" },
];
const MIN_CONFIDENCE = 0.5;
const CF_BASE = "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run";
const TOKEN = "router-secret-token-4321";

function chatAnswer(assignments: unknown): unknown {
  return { choices: [{ message: { content: JSON.stringify({ assignments }) } }] };
}

function prepare(apiStyle: "openai" | "cloudflare-clef", model = "gpt-router") {
  const prepared = prepareModelLevelRequest({ apiStyle, model, models: MODELS, levels: LEVELS });
  if (!prepared.ok) throw new Error(`prepare failed: ${prepared.failure.reason}`);
  return prepared.request;
}

describe("prepareModelLevelRequest (chat styles)", () => {
  it("lists the levels cheapest first and sends only catalog data about the models", () => {
    const body = prepare("openai").body as { messages: { content: string }[] };
    const [system, user] = body.messages;

    expect(system?.content.indexOf('"cheap"')).toBeLessThan(system?.content.indexOf('"strong"') ?? 0);
    expect(JSON.parse(user?.content ?? "{}")).toEqual({
      models: [
        { ref: "m1", provider: "antigravity", model: "gemini-4-hydrogen", efforts: ["low", "high"] },
        { ref: "m2", provider: "codex", model: "gpt-6.1-sol", label: "GPT 6.1 Sol" },
      ],
    });
  });

  it("keeps confident answers for known models and levels and drops the rest", () => {
    const outcome = prepare("openai").parse(
      chatAnswer([
        { ref: "m1", level: "Cheap", confidence: 0.9 },
        { ref: "m1", level: "strong", confidence: 0.95 },
        { ref: "m2", level: "strong", confidence: 0.2 },
        { ref: "m9", level: "cheap", confidence: 0.9 },
      ]),
      MIN_CONFIDENCE,
    );

    expect(outcome).toEqual({
      ok: true,
      suggestions: [
        { providerInstanceId: "antigravity", model: "gemini-4-hydrogen", levelKey: "cheap", confidence: 0.9 },
      ],
    });
  });

  it("reports a bad response shape when the answer has no assignments", () => {
    expect(prepare("openai").parse(chatAnswer(undefined), MIN_CONFIDENCE)).toEqual({
      ok: false,
      failure: { reason: "bad_response_shape" },
    });
  });

  it("asks about at most the request cap of models", () => {
    const many = Array.from({ length: MODEL_LEVEL_ROUTER_MAX_MODELS + 5 }, (_, index) => ({
      providerInstanceId: "codex",
      model: `model-${String(index)}`,
    }));
    const prepared = prepareModelLevelRequest({
      apiStyle: "openai",
      model: "gpt-router",
      models: many,
      levels: LEVELS,
    });
    if (!prepared.ok) throw new Error("prepare failed");
    const user = (prepared.request.body as { messages: { content: string }[] }).messages[1]?.content ?? "{}";

    expect((JSON.parse(user) as { models: unknown[] }).models).toHaveLength(MODEL_LEVEL_ROUTER_MAX_MODELS);
  });

  it("refuses to build a request without levels", () => {
    expect(prepareModelLevelRequest({ apiStyle: "openai", model: "m", models: MODELS, levels: [] })).toEqual({
      ok: false,
      failure: { reason: "no_run_levels" },
    });
  });
});

describe("prepareModelLevelRequest (Clef)", () => {
  it("asks one choice question per model and reads the chosen levels", () => {
    const request = prepare("cloudflare-clef", "@cf/cloudflare/clef");
    const body = request.body as { model: string; questions: Record<string, { criteria: Record<string, string> }> };

    expect(body.model).toBe("clef");
    expect(Object.keys(body.questions)).toEqual(["m1", "m2"]);
    expect(Object.keys(body.questions.m1?.criteria ?? {})).toEqual(["cheap", "standard", "strong"]);

    const outcome = request.parse(
      {
        success: true,
        result: {
          answers: {
            m1: { type: "choice", choice: "standard", confidence: 0.8 },
            m2: { type: "choice", choice: "strong", confidence: 0.3 },
          },
        },
      },
      MIN_CONFIDENCE,
    );

    expect(outcome).toEqual({
      ok: true,
      suggestions: [
        { providerInstanceId: "antigravity", model: "gemini-4-hydrogen", levelKey: "standard", confidence: 0.8 },
      ],
    });
  });

  it("refuses a router model that is not a Clef selector", () => {
    expect(
      prepareModelLevelRequest({
        apiStyle: "cloudflare-clef",
        model: "@cf/meta/llama",
        models: MODELS,
        levels: LEVELS,
      }),
    ).toEqual({
      ok: false,
      failure: { reason: "invalid_endpoint" },
    });
  });
});

describe("HttpRunProfileRouter.suggestModelLevels", () => {
  it("posts the request with the token and returns the parsed suggestions", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({
          success: true,
          result: { response: JSON.stringify({ assignments: [{ ref: "m2", level: "strong", confidence: 0.7 }] }) },
        }),
      );
    const router = new HttpRunProfileRouter({ baseUrl: CF_BASE, model: "@cf/meta/llama", apiToken: TOKEN, fetchFn });

    const outcome = await router.suggestModelLevels(MODELS, { levels: LEVELS });

    expect(outcome).toEqual({
      ok: true,
      suggestions: [{ providerInstanceId: "codex", model: "gpt-6.1-sol", levelKey: "strong", confidence: 0.7 }],
    });
    expect(fetchFn.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
  });

  it("redacts the token from an HTTP error and makes no request while disabled", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response(`bad token ${TOKEN}`, { status: 401 }));
    const router = new HttpRunProfileRouter({ baseUrl: CF_BASE, model: "@cf/meta/llama", apiToken: TOKEN, fetchFn });
    const disabled = new HttpRunProfileRouter({
      baseUrl: CF_BASE,
      model: "@cf/meta/llama",
      apiToken: TOKEN,
      fetchFn,
      enabled: false,
    });

    const outcome = await router.suggestModelLevels(MODELS, { levels: LEVELS });

    expect(outcome.ok).toBe(false);
    expect(JSON.stringify(outcome)).not.toContain(TOKEN);
    expect(await disabled.suggestModelLevels(MODELS, { levels: LEVELS })).toEqual({
      ok: false,
      failure: { reason: "router_disabled" },
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
