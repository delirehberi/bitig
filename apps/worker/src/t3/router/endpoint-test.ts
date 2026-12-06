import type { AiRouterApiStyle, RunLevel } from "@bitig/core";
import { buildAiRouterEndpointUrl, makeRouterValidationError } from "./endpoint-url";
import { type PreparedRouterRequest, prepareRouterRequest } from "./prepare";
import { redactSecret } from "./redact";
import {
  DEFAULT_ROUTER_TIMEOUT_MS,
  type RunProfileRouterTaskInput,
  type RunProfileSuggestion,
  type RunProfileSuggestionFailure,
} from "./types";

export interface TestAiRouterEndpointResult {
  readonly ok: boolean;
  readonly status?: number | undefined;
  readonly error?: string | undefined;
  readonly suggestion?: RunProfileSuggestion | undefined;
}

/** Maximum characters of an error response body shown to the person testing the endpoint. */
const ERROR_SNIPPET_MAX = 300;

const DIAGNOSTIC_TASK: RunProfileRouterTaskInput = {
  title: "Update button label in settings header",
  description: "Rename the Save button label in the settings header component.",
  checklist: [{ text: "Update label text", done: false }],
  labels: ["ui"],
};

interface TestAiRouterEndpointOptions {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiToken: string;
  readonly apiStyle?: AiRouterApiStyle | undefined;
  readonly levels: readonly RunLevel[];
  readonly effortValuesByLevel?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
}

function describePrepareFailure(failure: RunProfileSuggestionFailure, apiStyle: AiRouterApiStyle): string {
  if (failure.reason === "invalid_endpoint") {
    return "The model must be @cf/cloudflare/clef or @cf/cloudflare/clef-flash for the Clef API style.";
  }
  return apiStyle === "cloudflare-clef"
    ? "The Clef API style needs at least two run levels; the organisation has fewer configured."
    : "Organisation has no run levels configured.";
}

async function readTestResponse(
  response: Response,
  request: PreparedRouterRequest,
  apiToken: string,
): Promise<TestAiRouterEndpointResult> {
  const { status } = response;
  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    const snippet = redactSecret(errorText.trim().slice(0, ERROR_SNIPPET_MAX), apiToken);
    const summary = `Endpoint returned HTTP ${String(status)}`;
    return { ok: false, status, error: snippet ? `${summary}: ${snippet}` : summary };
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return { ok: false, status, error: "Endpoint did not return valid JSON." };
  }

  // minConfidence 0: the diagnostic checks the response shape, not the model's certainty.
  const outcome = request.parse(json, 0);
  if (outcome.ok) {
    return { ok: true, status, suggestion: outcome.suggestion };
  }
  return {
    ok: false,
    status,
    error:
      outcome.failure.reason === "bad_response_shape"
        ? "Endpoint response content was not valid JSON or had an unexpected shape."
        : "Endpoint response did not match the expected run profile schema.",
  };
}

async function sendTestRequest(
  endpointUrl: string,
  request: PreparedRouterRequest,
  options: Pick<TestAiRouterEndpointOptions, "apiToken" | "fetchFn" | "timeoutMs">,
): Promise<TestAiRouterEndpointResult> {
  const { apiToken, fetchFn = globalThis.fetch.bind(globalThis) } = options;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new Error("AI router request timed out"));
  }, options.timeoutMs ?? DEFAULT_ROUTER_TIMEOUT_MS);

  try {
    const response = await fetchFn(endpointUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request.body),
      signal: controller.signal,
    });
    return await readTestResponse(response, request, apiToken);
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

/**
 * Sends a tiny diagnostic request to the organisation's AI router endpoint (`POST /api/orgs/:id/ai-router/test`)
 * and reports either `{ ok: true, suggestion }` or `{ ok: false, error, status }` without ever exposing the token.
 */
export async function testAiRouterEndpoint(
  options: TestAiRouterEndpointOptions,
): Promise<TestAiRouterEndpointResult> {
  const { model, levels, effortValuesByLevel, apiStyle = "cloudflare-run" } = options;
  const endpointUrl = buildAiRouterEndpointUrl(options.baseUrl, model, apiStyle);
  const apiToken = options.apiToken.trim();
  if (!apiToken) {
    makeRouterValidationError("apiToken", "AI router API token is not set.");
  }

  const prepared = prepareRouterRequest({
    apiStyle,
    model,
    task: DIAGNOSTIC_TASK,
    context: { levels, effortValuesByLevel },
  });
  if (!prepared.ok) {
    return { ok: false, error: describePrepareFailure(prepared.failure, apiStyle) };
  }
  return sendTestRequest(endpointUrl, prepared.request, { ...options, apiToken });
}
