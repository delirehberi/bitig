import { vi } from "vitest";
import type { WorkQueueProjectRef } from "@bitig/core";
import { type WorkQueueRouterConfig, type WorkQueueRouterState } from "../../src/work-queue/parse-fallback";

export const ENCRYPTION_KEY = "work-queue-parse-test-secret-at-least-32-characters";

export const API_TOKEN = "router-test-token";

export const BASE_URL = "https://router.example.test/accounts/acc/ai/run";

export const MODEL = "@cf/test/parse-model";

export const OPENAI_BASE_URL = "https://router.example.test/v1";

export const PROJECTS: readonly WorkQueueProjectRef[] = [
  { key: "BIT", name: "Bitig" },
  { key: "WEB", name: "Website" },
];

export const READY_CONFIG: WorkQueueRouterConfig = {
  baseUrl: BASE_URL,
  model: MODEL,
  apiToken: API_TOKEN,
  apiStyle: "cloudflare-run",
};

export const READY: WorkQueueRouterState = { status: "ready", config: READY_CONFIG };

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Cloudflare Workers AI wrapper around a model answer. */
export function runWrapper(answer: unknown): Response {
  return jsonResponse({ success: true, result: { response: JSON.stringify(answer) } });
}

export function stubFetch(response: () => Response): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(() => Promise.resolve(response()));
}
