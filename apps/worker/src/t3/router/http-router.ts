import type { AiRouterApiStyle } from "@bitig/core";
import {
  type ModelLevelRouterContext,
  type ModelLevelRouterModel,
  type ModelLevelSuggestionOutcome,
  prepareModelLevelRequest,
} from "../model-level-router";
import { buildAiRouterEndpointUrl } from "./endpoint-url";
import { prepareRouterRequest } from "./prepare";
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
import { postRouterJson, type RouterPostResult } from "./post-json";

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
    const posted = await this.post(endpoint.url, prepared.request.body, context.signal);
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
    const posted = await this.post(endpoint.url, prepared.request.body, context.signal);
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

  private post(url: string, body: unknown, signal: AbortSignal | undefined): Promise<RouterPostResult> {
    const { fetchFn, apiToken, timeoutMs } = this;
    return postRouterJson({ fetchFn, apiToken, timeoutMs, url, body, signal });
  }
}
