import type { AiRouterApiStyle, RunLevel } from "@bitig/core";
import { buildAiRouterEndpointUrl, makeRouterValidationError } from "./endpoint-url";
import { prepareRouterRequest } from "./prepare";
import { redactSecret } from "./redact";
import { DEFAULT_ROUTER_TIMEOUT_MS, type RunProfileSuggestion } from "./types";

export interface TestAiRouterEndpointResult {
  readonly ok: boolean;
  readonly status?: number | undefined;
  readonly error?: string | undefined;
  readonly suggestion?: RunProfileSuggestion | undefined;
}

/**
 * Sends a tiny diagnostic request to the organisation's AI router endpoint (`POST /api/orgs/:id/ai-router/test`)
 * and reports either `{ ok: true, suggestion }` or `{ ok: false, error, status }` without ever exposing the token.
 */
export async function testAiRouterEndpoint(options: {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiToken: string;
  readonly apiStyle?: AiRouterApiStyle | undefined;
  readonly levels: readonly RunLevel[];
  readonly effortValuesByLevel?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<TestAiRouterEndpointResult> {
  const apiStyle = options.apiStyle ?? "cloudflare-run";
  const endpointUrl = buildAiRouterEndpointUrl(options.baseUrl, options.model, apiStyle);
  const apiToken = options.apiToken.trim();
  if (!apiToken) {
    makeRouterValidationError("apiToken", "AI router API token is not set.");
  }

  const prepared = prepareRouterRequest({
    apiStyle,
    model: options.model,
    task: {
      title: "Update button label in settings header",
      description: "Rename the Save button label in the settings header component.",
      checklist: [{ text: "Update label text", done: false }],
      labels: ["ui"],
    },
    context: {
      levels: options.levels,
      ...(options.effortValuesByLevel ? { effortValuesByLevel: options.effortValuesByLevel } : {}),
    },
  });
  if (!prepared.ok) {
    return {
      ok: false,
      error:
        prepared.failure.reason === "invalid_endpoint"
          ? "The model must be @cf/cloudflare/clef or @cf/cloudflare/clef-flash for the Clef API style."
          : apiStyle === "cloudflare-clef"
            ? "The Clef API style needs at least two run levels; the organisation has fewer configured."
            : "Organisation has no run levels configured.",
    };
  }
  const requestBody = prepared.request.body;

  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? DEFAULT_ROUTER_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new Error("AI router request timed out"));
  }, timeoutMs);

  try {
    const response = await fetchFn(endpointUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      const snippet = redactSecret(errorText.trim().slice(0, 300), apiToken);
      return {
        ok: false,
        status: response.status,
        error: snippet
          ? `Endpoint returned HTTP ${String(response.status)}: ${snippet}`
          : `Endpoint returned HTTP ${String(response.status)}`,
      };
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return {
        ok: false,
        status: response.status,
        error: "Endpoint did not return valid JSON.",
      };
    }

    // minConfidence 0: the diagnostic checks the response shape, not the model's certainty.
    const outcome = prepared.request.parse(json, 0);
    if (!outcome.ok) {
      return {
        ok: false,
        status: response.status,
        error:
          outcome.failure.reason === "bad_response_shape"
            ? "Endpoint response content was not valid JSON or had an unexpected shape."
            : "Endpoint response did not match the expected run profile schema.",
      };
    }

    return {
      ok: true,
      status: response.status,
      suggestion: outcome.suggestion,
    };
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: redactSecret(rawMessage || "Failed to reach AI router endpoint.", apiToken),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
