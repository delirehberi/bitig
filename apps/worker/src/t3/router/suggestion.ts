import {
  RunProfileConfidenceSchema,
  RunProfileEffortSchema,
  RunProfileReasonSchema,
  RunProfileTouchesSchema,
} from "@bitig/core";
import type { BuiltRouterRequest } from "./request";
import { DEFAULT_ROUTER_MIN_CONFIDENCE, failed, type RunProfileSuggestionOutcome } from "./types";

export function validateRouterSuggestionPayload(
  raw: unknown,
  built: BuiltRouterRequest,
  minConfidence = DEFAULT_ROUTER_MIN_CONFIDENCE,
): RunProfileSuggestionOutcome {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return failed({ reason: "bad_response_shape" });
  }
  const obj = raw as Record<string, unknown>;

  // Reject unexpected extra keys. The key itself comes from model output, so it is not echoed.
  const allowedKeys = new Set(["level", "effort", "touches", "parallelSafe", "reason", "confidence"]);
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      return failed({ reason: "validation_failed", field: "unexpectedKey" });
    }
  }

  if (typeof obj.level !== "string") {
    return failed({ reason: "validation_failed", field: "level" });
  }
  const levelKey = obj.level.trim().toLowerCase();
  if (!built.allowedLevels.has(levelKey)) {
    return failed({ reason: "validation_failed", field: "level" });
  }

  let validatedEffort: string | undefined;
  if (obj.effort !== undefined && obj.effort !== null) {
    if (typeof obj.effort !== "string") {
      return failed({ reason: "validation_failed", field: "effort" });
    }
    const parsedEffort = RunProfileEffortSchema.safeParse(obj.effort);
    if (!parsedEffort.success) {
      return failed({ reason: "validation_failed", field: "effort" });
    }
    const allowedEfforts = built.allowedEffortsByLevel.get(levelKey);
    if (!allowedEfforts?.has(parsedEffort.data)) {
      return failed({ reason: "validation_failed", field: "effort" });
    }
    validatedEffort = parsedEffort.data;
  }

  if (!Array.isArray(obj.touches) || !obj.touches.every((item) => typeof item === "string")) {
    return failed({ reason: "validation_failed", field: "touches" });
  }
  const parsedTouches = RunProfileTouchesSchema.safeParse(obj.touches);
  if (!parsedTouches.success) {
    return failed({ reason: "validation_failed", field: "touches" });
  }

  if (typeof obj.parallelSafe !== "boolean") {
    return failed({ reason: "validation_failed", field: "parallelSafe" });
  }

  if (typeof obj.reason !== "string") {
    return failed({ reason: "validation_failed", field: "reason" });
  }
  const parsedReason = RunProfileReasonSchema.safeParse(obj.reason);
  if (!parsedReason.success) {
    return failed({ reason: "validation_failed", field: "reason" });
  }

  if (typeof obj.confidence !== "number" || !Number.isFinite(obj.confidence)) {
    return failed({ reason: "validation_failed", field: "confidence" });
  }
  const parsedConfidence = RunProfileConfidenceSchema.safeParse(obj.confidence);
  if (!parsedConfidence.success) {
    return failed({ reason: "validation_failed", field: "confidence" });
  }
  if (parsedConfidence.data < minConfidence) {
    return failed({ reason: "low_confidence", confidence: parsedConfidence.data });
  }

  return {
    ok: true,
    suggestion: {
      level: levelKey,
      ...(validatedEffort !== undefined ? { effort: validatedEffort } : {}),
      touches: parsedTouches.data,
      parallelSafe: obj.parallelSafe,
      reason: parsedReason.data,
      confidence: parsedConfidence.data,
    },
  };
}
