import type { RunLevel, RunLevelKey } from "@bitig/core";
import type {
  ModelLevelRouterContext,
  ModelLevelRouterModel,
  ModelLevelSuggestionOutcome,
} from "../model-level-router";

export const DEFAULT_ROUTER_TIMEOUT_MS = 15_000;
export const DEFAULT_ROUTER_MIN_CONFIDENCE = 0.5;
export const DEFAULT_ROUTER_EFFORT_VALUES = ["low", "medium", "high"] as const;

export interface RunProfileSuggestion {
  readonly level: RunLevelKey;
  readonly effort?: string | undefined;
  readonly touches: string[];
  readonly parallelSafe: boolean;
  readonly reason: string;
  readonly confidence: number;
}

export interface RunProfileRouterTaskInput {
  readonly title: string;
  readonly description?: string | undefined;
  readonly checklist?: readonly { readonly text: string; readonly done: boolean }[] | null | undefined;
  readonly labels?: readonly string[] | null | undefined;
}

export interface RunProfileRouterContext {
  readonly levels: readonly RunLevel[];
  /**
   * Optional per-level allowed effort values offered by the level's mapped model.
   * When omitted for a level, defaults to `DEFAULT_ROUTER_EFFORT_VALUES` (`["low", "medium", "high"]`)
   * plus any string effort option configured on that level's model selection.
   */
  readonly effortValuesByLevel?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly serialPaths?: readonly string[] | undefined;
  readonly repoMap?: readonly string[] | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Why the router produced no suggestion (#BIT-208). Carries only the classification and small
 * non-sensitive values (HTTP status, failing field, confidence); never tokens. `http_error.detail`
 * is a truncated, token-redacted response body for server logs only (#BIT-210); the service strips
 * it before the failure is returned to clients.
 */
export type RunProfileSuggestionFailure =
  | { readonly reason: "router_disabled" }
  | { readonly reason: "not_configured" }
  | { readonly reason: "no_token" }
  | { readonly reason: "decrypt_failed" }
  | { readonly reason: "store_unavailable" }
  | { readonly reason: "invalid_endpoint" }
  | { readonly reason: "no_run_levels" }
  | { readonly reason: "http_error"; readonly status: number; readonly detail?: string }
  | { readonly reason: "timeout" }
  | { readonly reason: "aborted" }
  | { readonly reason: "network_error" }
  | { readonly reason: "bad_response_shape" }
  | { readonly reason: "validation_failed"; readonly field: string }
  | { readonly reason: "low_confidence"; readonly confidence: number };

export type RunProfileSuggestionOutcome =
  | { readonly ok: true; readonly suggestion: RunProfileSuggestion }
  | { readonly ok: false; readonly failure: RunProfileSuggestionFailure };

/**
 * Pluggable task run profile router (#BIT-187).
 * Another decider (e.g. an ACP decision model reached through T3) can replace the HTTP router later.
 */
export interface RunProfileRouter {
  suggest(
    task: RunProfileRouterTaskInput,
    context: RunProfileRouterContext,
  ): Promise<RunProfileSuggestionOutcome>;
  /** Suggests a run level for catalog models no family rule knows (BIT-296). */
  suggestModelLevels?(
    models: readonly ModelLevelRouterModel[],
    context: ModelLevelRouterContext,
  ): Promise<ModelLevelSuggestionOutcome>;
}

export function failed(failure: RunProfileSuggestionFailure): RunProfileSuggestionOutcome {
  return { ok: false, failure };
}
