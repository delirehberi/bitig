import type { AiRouterApiStyle } from "@bitig/core";
import { extractRawRouterPayload, resolveClefModelSelector } from "../router-payload";
import { buildClefRequest, validateClefResponse } from "./clef";
import { buildRouterRequest } from "./request";
import { validateRouterSuggestionPayload } from "./suggestion";
import {
  failed,
  type RunProfileRouterContext,
  type RunProfileRouterTaskInput,
  type RunProfileSuggestionFailure,
  type RunProfileSuggestionOutcome,
} from "./types";

export interface PreparedRouterRequest {
  readonly body: unknown;
  /** Extracts and validates a suggestion from the endpoint's parsed JSON response. */
  readonly parse: (json: unknown, minConfidence: number) => RunProfileSuggestionOutcome;
}

export type PreparedRouterRequestResult =
  | { readonly ok: true; readonly request: PreparedRouterRequest }
  | { readonly ok: false; readonly failure: RunProfileSuggestionFailure };

/**
 * Builds the request body and response parser for an API style, so `HttpRunProfileRouter.suggest`
 * and `testAiRouterEndpoint` cannot drift apart (#BIT-210).
 */
export function prepareRouterRequest(args: {
  readonly apiStyle: AiRouterApiStyle;
  readonly model: string;
  readonly task: RunProfileRouterTaskInput;
  readonly context: RunProfileRouterContext;
}): PreparedRouterRequestResult {
  const { apiStyle, task, context } = args;
  const model = args.model.trim();

  if (apiStyle === "cloudflare-clef") {
    const selector = resolveClefModelSelector(model);
    if (!selector) {
      return { ok: false, failure: { reason: "invalid_endpoint" } };
    }
    const built = buildClefRequest(task, context, selector);
    if (!built) {
      return { ok: false, failure: { reason: "no_run_levels" } };
    }
    return {
      ok: true,
      request: {
        body: built.body,
        parse: (json, minConfidence) => validateClefResponse(json, built, minConfidence),
      },
    };
  }

  const built = buildRouterRequest(task, context);
  if (!built) {
    return { ok: false, failure: { reason: "no_run_levels" } };
  }
  const body =
    apiStyle === "cloudflare-run"
      ? {
          messages: built.messages,
          response_format: {
            type: "json_schema",
            json_schema: built.jsonSchema,
          },
        }
      : {
          model,
          messages: built.messages,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "run_profile_suggestion",
              strict: true,
              schema: built.jsonSchema,
            },
          },
        };
  return {
    ok: true,
    request: {
      body,
      parse: (json, minConfidence) => {
        let extracted: unknown;
        try {
          extracted = extractRawRouterPayload(json, apiStyle);
        } catch {
          return failed({ reason: "bad_response_shape" });
        }
        return validateRouterSuggestionPayload(extracted, built, minConfidence);
      },
    },
  };
}
