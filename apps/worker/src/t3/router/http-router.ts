import type { AiRouterApiStyle } from "@bitig/core";
import {
  type ModelLevelRouterContext,
  type ModelLevelRouterModel,
  type ModelLevelSuggestionOutcome,
  prepareModelLevelRequest,
} from "../model-level-router";
import { buildAiRouterEndpointUrl } from "./endpoint-url";
import { prepareRouterRequest } from "./prepare";
import { redactSecret } from "./redact";
import {
  DEFAULT_ROUTER_MIN_CONFIDENCE,
  DEFAULT_ROUTER_TIMEOUT_MS,
  failed,
  type RunProfileRouter,
  type RunProfileRouterContext,
  type RunProfileRouterTaskInput,
  type RunProfileSuggestionFailure,
  type RunProfileSuggestionOutcome,
} from "./types";

/** Maximum characters of an error response body kept in the `http_error` log detail. */
const HTTP_ERROR_DETAIL_MAX = 300;

export interface HttpRunProfileRouterOptions {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiToken: string;
  readonly apiStyle?: AiRouterApiStyle | undefined;
  readonly enabled?: boolean | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
  readonly minConfidence?: number | undefined;
}

export class HttpRunProfileRouter implements RunProfileRouter {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly apiToken: string;
  private readonly apiStyle: AiRouterApiStyle;
  private readonly enabled: boolean;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly minConfidence: number;

  constructor(options: HttpRunProfileRouterOptions) {
    this.baseUrl = options.baseUrl.trim();
    this.model = options.model.trim();
    this.apiToken = options.apiToken.trim();
    this.apiStyle = options.apiStyle ?? "cloudflare-run";
    this.enabled = options.enabled ?? true;
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_ROUTER_TIMEOUT_MS;
    this.minConfidence = options.minConfidence ?? DEFAULT_ROUTER_MIN_CONFIDENCE;
  }

  async suggest(
    task: RunProfileRouterTaskInput,
    context: RunProfileRouterContext,
  ): Promise<RunProfileSuggestionOutcome> {
    const endpoint = this.endpoint();
    if (!endpoint.ok) {
      return failed(endpoint.failure);
    }
    const prepared = prepareRouterRequest({
      apiStyle: this.apiStyle,
      model: this.model,
      task,
      context,
    });
    if (!prepared.ok) {
      return failed(prepared.failure);
    }
    const posted = await this.postJson(endpoint.url, prepared.request.body, context.signal);
    return posted.ok ? prepared.request.parse(posted.json, this.minConfidence) : failed(posted.failure);
  }

  async suggestModelLevels(
    models: readonly ModelLevelRouterModel[],
    context: ModelLevelRouterContext,
  ): Promise<ModelLevelSuggestionOutcome> {
    const endpoint = this.endpoint();
    if (!endpoint.ok) {
      return endpoint;
    }
    const prepared = prepareModelLevelRequest({
      apiStyle: this.apiStyle,
      model: this.model,
      models,
      levels: context.levels,
    });
    if (!prepared.ok) {
      return prepared;
    }
    const posted = await this.postJson(endpoint.url, prepared.request.body, context.signal);
    return posted.ok ? prepared.request.parse(posted.json, this.minConfidence) : posted;
  }

  private endpoint():
    | { readonly ok: true; readonly url: string }
    | { readonly ok: false; readonly failure: RunProfileSuggestionFailure } {
    if (!this.enabled) {
      return { ok: false, failure: { reason: "router_disabled" } };
    }
    if (!this.apiToken) {
      return { ok: false, failure: { reason: "no_token" } };
    }
    if (!this.baseUrl || !this.model) {
      return { ok: false, failure: { reason: "not_configured" } };
    }
    try {
      return { ok: true, url: buildAiRouterEndpointUrl(this.baseUrl, this.model, this.apiStyle) };
    } catch {
      return { ok: false, failure: { reason: "invalid_endpoint" } };
    }
  }

  /** POSTs one JSON body to the router with the token, the timeout and the caller's abort signal. */
  private async postJson(
    endpointUrl: string,
    requestBody: unknown,
    signal: AbortSignal | undefined,
  ): Promise<
    | { readonly ok: true; readonly json: unknown }
    | { readonly ok: false; readonly failure: RunProfileSuggestionFailure }
  > {
    const fail = (failure: RunProfileSuggestionFailure) => ({ ok: false as const, failure });
    const controller = new AbortController();
    // Object state so the flag set inside the timer callback is not narrowed to `false` below.
    const timeoutState = { fired: false };
    const timeoutId = setTimeout(() => {
      timeoutState.fired = true;
      controller.abort(new Error("AI router request timed out"));
    }, this.timeoutMs);
    const onExternalAbort = () => {
      controller.abort(signal?.reason);
    };
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeoutId);
        return fail({ reason: "aborted" });
      }
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    // Timeouts and external aborts surface as fetch/body-read rejections; classify them before
    // falling back to a generic network failure or an unreadable body.
    const transportFailure = (): RunProfileSuggestionFailure => {
      if (timeoutState.fired) return { reason: "timeout" };
      if (signal?.aborted) return { reason: "aborted" };
      return { reason: "network_error" };
    };

    try {
      let response: Response;
      try {
        response = await this.fetchFn(endpointUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });
      } catch {
        return fail(transportFailure());
      }

      if (!response.ok) {
        // Redact before truncating so a token cut at the boundary cannot survive.
        const bodyText = redactSecret(
          (await response.text().catch(() => "")).trim(),
          this.apiToken,
        ).slice(0, HTTP_ERROR_DETAIL_MAX);
        return fail({
          reason: "http_error",
          status: response.status,
          ...(bodyText ? { detail: bodyText } : {}),
        });
      }

      try {
        return { ok: true, json: await response.json() };
      } catch {
        const interrupted = timeoutState.fired || signal?.aborted === true;
        return fail(interrupted ? transportFailure() : { reason: "bad_response_shape" });
      }
    } finally {
      clearTimeout(timeoutId);
      if (signal) {
        signal.removeEventListener("abort", onExternalAbort);
      }
    }
  }
}
