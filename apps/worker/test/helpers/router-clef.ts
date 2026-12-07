import type { RunLevel } from "@bitig/core";
import { HttpRunProfileRouter } from "../../src/t3/router";

export const CF_BASE = "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run";

export const CLEF_MODEL = "@cf/cloudflare/clef";

export const TOKEN = "clef-secret-token-4321";

export const LEVELS: readonly RunLevel[] = [
  { key: "cheap", label: "Cheap", description: "Small, well-scoped edits", order: 0 },
  { key: "standard", label: "Standard", description: "Everyday feature work", order: 1 },
  { key: "strong", label: "Strong", description: "Complex architecture", order: 2 },
];

export const TASK = { title: "Fix typo in README", description: "Update README.md", labels: ["docs"] };

export const EFFORTS_BY_LEVEL = {
  cheap: ["low", "medium"],
  standard: ["low", "medium", "high"],
  strong: ["medium", "high"],
};

export function clefAnswer(overrides: {
  level?: unknown;
  confidence?: unknown;
  effort?: unknown;
  probabilities?: unknown;
}): Record<string, unknown> {
  const levelChoice = overrides.level ?? "standard";
  return {
    model: "clef",
    answers: {
      level: {
        type: "choice",
        choice: levelChoice,
        probabilities: overrides.probabilities ?? { cheap: 0.1, standard: 0.82, strong: 0.08 },
        confidence: overrides.confidence ?? 0.82,
      },
      ...(overrides.effort !== undefined
        ? {
            effort: {
              type: "choice",
              choice: overrides.effort,
              probabilities: { low: 0.2, medium: 0.7, high: 0.1 },
              confidence: 0.7,
            },
          }
        : {}),
    },
    usage: { input_tokens: 120, output_tokens: 4 },
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function makeRouter(fetchFn: typeof fetch, model = CLEF_MODEL): HttpRunProfileRouter {
  return new HttpRunProfileRouter({
    baseUrl: CF_BASE,
    model,
    apiToken: TOKEN,
    apiStyle: "cloudflare-clef",
    fetchFn,
  });
}
