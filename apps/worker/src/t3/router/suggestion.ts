import {
  RunProfileConfidenceSchema,
  RunProfileEffortSchema,
  RunProfileReasonSchema,
  RunProfileTouchesSchema,
} from "@bitig/core";
import { omitUndefined } from "../records";
import { isPlainRecord } from "../router-payload";
import type { BuiltRouterRequest } from "./request";
import { DEFAULT_ROUTER_MIN_CONFIDENCE, failed, type RunProfileSuggestionOutcome } from "./types";

const SUGGESTION_KEYS: ReadonlySet<string> = new Set([
  "level",
  "effort",
  "touches",
  "parallelSafe",
  "reason",
  "confidence",
]);

export function invalidField(field: string): RunProfileSuggestionOutcome {
  return failed({ reason: "validation_failed", field });
}

/** The run level key a router answered, or `undefined` when the organisation has no such level. */
export function readLevelKey(value: unknown, allowedLevels: ReadonlySet<string>): string | undefined {
  const key = typeof value === "string" ? value.trim().toLowerCase() : undefined;
  return key !== undefined && allowedLevels.has(key) ? key : undefined;
}

/** The effort a router answered, or `undefined` when the level does not offer it. */
export function readEffort(value: unknown, allowedEfforts: ReadonlySet<string> | undefined): string | undefined {
  const effort = RunProfileEffortSchema.safeParse(value).data;
  return effort !== undefined && allowedEfforts?.has(effort) ? effort : undefined;
}

function readSuggestion(raw: Record<string, unknown>, built: BuiltRouterRequest): RunProfileSuggestionOutcome {
  const level = readLevelKey(raw.level, built.allowedLevels);
  if (level === undefined) return invalidField("level");

  const hasEffort = raw.effort !== undefined && raw.effort !== null;
  const effort = readEffort(raw.effort, built.allowedEffortsByLevel.get(level));
  if (hasEffort && effort === undefined) return invalidField("effort");

  const touches = RunProfileTouchesSchema.safeParse(raw.touches).data;
  if (!touches) return invalidField("touches");

  const { parallelSafe } = raw;
  if (typeof parallelSafe !== "boolean") return invalidField("parallelSafe");

  const reason = RunProfileReasonSchema.safeParse(raw.reason).data;
  if (reason === undefined) return invalidField("reason");

  const confidence = RunProfileConfidenceSchema.safeParse(raw.confidence).data;
  if (confidence === undefined) return invalidField("confidence");

  return {
    ok: true,
    suggestion: { level, ...omitUndefined({ effort }), touches, parallelSafe, reason, confidence },
  };
}

export function validateRouterSuggestionPayload(
  raw: unknown,
  built: BuiltRouterRequest,
  minConfidence = DEFAULT_ROUTER_MIN_CONFIDENCE,
): RunProfileSuggestionOutcome {
  if (!isPlainRecord(raw)) {
    return failed({ reason: "bad_response_shape" });
  }
  // Reject unexpected extra keys. The key itself comes from model output, so it is not echoed.
  if (Object.keys(raw).some((key) => !SUGGESTION_KEYS.has(key))) {
    return invalidField("unexpectedKey");
  }

  const outcome = readSuggestion(raw, built);
  if (outcome.ok && outcome.suggestion.confidence < minConfidence) {
    return failed({ reason: "low_confidence", confidence: outcome.suggestion.confidence });
  }
  return outcome;
}
