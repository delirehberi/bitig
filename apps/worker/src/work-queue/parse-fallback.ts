/**
 * Model fallback for the work queue prompt parser (#BIT-201).
 *
 * The deterministic parser in `@bitig/core` runs first. Only when it finds no
 * codes or leaves meaningful words unparsed, this module asks the organisation's
 * AI router for codes and ranges. The model's answer is validated against a
 * strict schema, re-serialised into code text, and parsed again by the core
 * rules, so the model can never invent project keys or exceed the item cap.
 *
 * Any failure (router disabled, timeout, transport error, invalid JSON, invalid
 * shape) returns the deterministic result with a warning. This module never
 * calls T3 and never throws for router problems.
 */

import { parseWorkQueuePrompt, type WorkQueueParseResult, type WorkQueueProjectRef } from "@bitig/core";
import { callRouterForParse } from "./parse-fallback/model-call";
import { mergeUnknownKeys, modelResponseToText, type WorkQueueModelResponse } from "./parse-fallback/model-response";
import type { WorkQueueRouterConfig, WorkQueueRouterState } from "./parse-fallback/router-state";

export {
  resolveWorkQueueRouterState,
  type WorkQueueRouterConfig,
  type WorkQueueRouterState,
} from "./parse-fallback/router-state";

const WORK_QUEUE_PARSE_TIMEOUT_MS = 8_000;
/** Longer prompts are not sent to the model; the deterministic result is returned instead. */
export const WORK_QUEUE_PROMPT_MAX_CHARS = 2_000;

export type WorkQueueFallbackStatus =
  | "not_needed"
  | "applied"
  | "router_unavailable"
  | "failed";

export interface WorkQueueFallbackParseResult extends WorkQueueParseResult {
  readonly fallback: WorkQueueFallbackStatus;
}

export interface WorkQueueFallbackOptions {
  readonly text: string;
  readonly projects: readonly WorkQueueProjectRef[];
  readonly router: WorkQueueRouterState;
  readonly fetchFn?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** The deterministic result, with a note on why the model was not used. */
function keepDeterministic(
  deterministic: WorkQueueParseResult,
  fallback: WorkQueueFallbackStatus,
  note: string,
): WorkQueueFallbackParseResult {
  return {
    ...deterministic,
    warnings: [...deterministic.warnings, `AI parse fallback ${note}; showing the deterministic result.`],
    fallback,
  };
}

function mergeModelAnswer(
  options: WorkQueueFallbackOptions,
  deterministic: WorkQueueParseResult,
  response: WorkQueueModelResponse,
): WorkQueueFallbackParseResult {
  const modelParse = parseWorkQueuePrompt(modelResponseToText(response), options.projects);
  const combined = parseWorkQueuePrompt(`${options.text}\n${modelResponseToText(response)}`, options.projects);
  const warnings = [...new Set([...combined.warnings, ...modelParse.warnings])];
  if (modelParse.unknownKeys.length > 0) {
    warnings.push(
      `AI suggested unknown project key(s) ${modelParse.unknownKeys.map((unknown) => unknown.key).join(", ")}; ignored.`,
    );
  }

  return {
    items: combined.items,
    unknownKeys: mergeUnknownKeys(deterministic.unknownKeys, modelParse.unknownKeys),
    unparsed: deterministic.unparsed,
    warnings,
    fallback: "applied",
  };
}

function askRouter(options: WorkQueueFallbackOptions, config: WorkQueueRouterConfig) {
  return callRouterForParse({
    config,
    text: options.text,
    projects: options.projects,
    fetchFn: options.fetchFn ?? globalThis.fetch.bind(globalThis),
    timeoutMs: options.timeoutMs ?? WORK_QUEUE_PARSE_TIMEOUT_MS,
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

/**
 * Runs the deterministic parser and, when it finds nothing or leaves unparsed
 * words, asks the AI router to fill the gap. Model codes are merged only after
 * they pass the core parser rules.
 */
export async function parseWorkQueuePromptWithFallback(
  options: WorkQueueFallbackOptions,
): Promise<WorkQueueFallbackParseResult> {
  const deterministic = parseWorkQueuePrompt(options.text, options.projects);
  const needsFallback =
    options.text.trim().length > 0 && (deterministic.items.length === 0 || deterministic.unparsed.length > 0);
  if (!needsFallback) {
    return { ...deterministic, fallback: "not_needed" };
  }

  if (options.router.status === "unavailable") {
    return keepDeterministic(deterministic, "router_unavailable", `skipped (${options.router.reason})`);
  }

  if (options.text.length > WORK_QUEUE_PROMPT_MAX_CHARS) {
    const limit = String(WORK_QUEUE_PROMPT_MAX_CHARS);
    return keepDeterministic(deterministic, "failed", `skipped (prompt longer than ${limit} characters)`);
  }

  const call = await askRouter(options, options.router.config);
  if (!call.ok) return keepDeterministic(deterministic, "failed", `failed (${call.reason})`);
  return mergeModelAnswer(options, deterministic, call.response);
}
