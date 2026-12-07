import type { WorkQueueUnknownKey } from "@bitig/core";
import { z } from "zod";

const WORK_QUEUE_RESPONSE_MAX_CODES = 200;
const WORK_QUEUE_RESPONSE_MAX_RANGES = 50;
const WORK_QUEUE_MAX_REFERENCE_NUMBER = 999_999_999;
const JSON_FENCE_PATTERN = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;
const PROJECT_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]{1,9}$/;
const CODE_PATTERN = /^#?[A-Za-z][A-Za-z0-9]{1,9}-[0-9]{1,9}$/;

const ModelRangeSchema = z.object({
  key: z.string().regex(PROJECT_KEY_PATTERN),
  from: z.number().int().min(1).max(WORK_QUEUE_MAX_REFERENCE_NUMBER),
  to: z.number().int().min(1).max(WORK_QUEUE_MAX_REFERENCE_NUMBER),
});

/** Strict contract for the model's JSON answer. Anything else is rejected as a whole. */
export const WorkQueueModelResponseSchema = z.object({
  codes: z.array(z.string().regex(CODE_PATTERN)).max(WORK_QUEUE_RESPONSE_MAX_CODES),
  ranges: z.array(ModelRangeSchema).max(WORK_QUEUE_RESPONSE_MAX_RANGES),
});

export type WorkQueueModelResponse = z.output<typeof WorkQueueModelResponseSchema>;

export type FallbackFailureReason =
  "timeout" | "aborted" | "network_error" | "http_error" | "invalid_json" | "invalid_shape";

export type ModelCallOutcome =
  | { readonly ok: true; readonly response: WorkQueueModelResponse }
  | {
      readonly ok: false;
      readonly reason: FallbackFailureReason | "invalid_endpoint" | "unsupported_api_style";
      readonly status?: number;
    };

/** Accepts the Workers AI wrapper and OpenAI chat-completions shapes, then validates the payload. */
export function parseModelPayload(body: unknown): ModelCallOutcome {
  const payload = extractPayload(body);
  if (payload === undefined) {
    return { ok: false, reason: "invalid_shape" };
  }

  let value: unknown = payload;
  if (typeof payload === "string") {
    const fenced = JSON_FENCE_PATTERN.exec(payload.trim());
    const candidate = fenced ? (fenced[1]?.trim() ?? "") : payload.trim();
    try {
      value = JSON.parse(candidate);
    } catch {
      return { ok: false, reason: "invalid_json" };
    }
  }

  const parsed = WorkQueueModelResponseSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, reason: "invalid_shape" };
  }
  return { ok: true, response: parsed.data };
}

function chatContent(choices: unknown): unknown {
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  return message?.content;
}

function extractPayload(body: unknown): unknown {
  if (!body || typeof body !== "object") return undefined;
  const record = body as Record<string, unknown>;

  const result = record.result;
  if (result && typeof result === "object" && "response" in result) {
    return (result as Record<string, unknown>).response;
  }
  if ("response" in record) {
    return record.response;
  }
  return chatContent(record.choices);
}

/**
 * Re-serialises validated model output into code text for the core parser.
 * Codes and ranges pass through the same rules as typed input (caps, unknown keys).
 */
export function modelResponseToText(response: WorkQueueModelResponse): string {
  const codes = response.codes.map((code) => code.replace(/^#/, ""));
  const ranges = response.ranges.map(
    (range) => `${range.key.toUpperCase()}-${String(range.from)}..${range.key.toUpperCase()}-${String(range.to)}`,
  );
  return [...codes, ...ranges].join(", ");
}

export function mergeUnknownKeys(
  base: readonly WorkQueueUnknownKey[],
  extra: readonly WorkQueueUnknownKey[],
): WorkQueueUnknownKey[] {
  const byKey = new Map<string, WorkQueueUnknownKey>();
  for (const unknown of [...base, ...extra]) {
    if (!byKey.has(unknown.key)) byKey.set(unknown.key, unknown);
  }
  return [...byKey.values()];
}
