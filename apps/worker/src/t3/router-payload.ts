import type { AiRouterApiStyle } from "@bitig/core";
import { isRecord } from "./records";

/**
 * Reading AI router responses (#BIT-187, #BIT-210), shared by the run-profile router and the
 * model-level router (BIT-296).
 */

/** Model selectors accepted by the Clef decision-model API (`@cf/cloudflare/clef[-flash]`, #BIT-210). */
export const CLEF_MODEL_SELECTORS = ["clef", "clef-flash"] as const;
export type ClefModelSelector = (typeof CLEF_MODEL_SELECTORS)[number];

/** Resolves the Clef `model` selector from a configured model id such as `@cf/cloudflare/clef-flash`. */
export function resolveClefModelSelector(model: string): ClefModelSelector | undefined {
  const lastSegment = model.trim().split("/").pop()?.trim().toLowerCase();
  return CLEF_MODEL_SELECTORS.find((selector) => selector === lastSegment);
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unwrapJsonString(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? (fenced[1]?.trim() ?? "") : trimmed;
  return JSON.parse(candidate);
}

/** The `response` field of a Cloudflare result, parsed when it is JSON text. */
function readResponseField(record: Record<string, unknown>): unknown {
  return typeof record.response === "string" ? unwrapJsonString(record.response) : record.response;
}

function readCloudflareRunAnswer(record: Record<string, unknown>): unknown {
  if (isRecord(record.result)) {
    const response = readResponseField(record.result);
    if (response !== undefined) return response;
    if ("level" in record.result) return record.result;
  }
  return readResponseField(record);
}

/** The first message of an OpenAI `chat/completions` response. */
function readChatAnswer(record: Record<string, unknown>): unknown {
  const first: unknown = Array.isArray(record.choices) ? record.choices[0] : undefined;
  const message = isRecord(first) ? first.message : undefined;
  const content = isRecord(message) ? message.content : undefined;
  if (typeof content === "string") return unwrapJsonString(content);
  return isRecord(content) ? content : undefined;
}

/** The JSON answer inside a router response, for the chat-style API styles. Throws on unparseable JSON text. */
export function extractRawRouterPayload(body: unknown, apiStyle: AiRouterApiStyle): unknown {
  if (!isRecord(body)) return undefined;

  if (apiStyle === "cloudflare-run") {
    if (body.success === false) return undefined;
    const answer = readCloudflareRunAnswer(body);
    if (answer !== undefined) return answer;
  }

  // OpenAI / chat/completions format (also supported as fallback)
  const chatAnswer = readChatAnswer(body);
  if (chatAnswer !== undefined) return chatAnswer;

  // Fallback to result.response if an OpenAI style setting was pointed at a CF wrapper
  return isRecord(body.result) ? readResponseField(body.result) : undefined;
}
