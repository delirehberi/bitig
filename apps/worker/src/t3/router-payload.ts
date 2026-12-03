import type { AiRouterApiStyle } from "@bitig/core";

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

/** The JSON answer inside a router response, for the chat-style API styles. Throws on unparseable JSON text. */
export function extractRawRouterPayload(body: unknown, apiStyle: AiRouterApiStyle): unknown {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  const record = body as Record<string, unknown>;

  if (apiStyle === "cloudflare-run") {
    if (record.success === false) {
      return undefined;
    }
    const result = record.result;
    if (result && typeof result === "object") {
      const resultObj = result as Record<string, unknown>;
      if ("response" in resultObj && resultObj.response !== undefined) {
        return typeof resultObj.response === "string"
          ? unwrapJsonString(resultObj.response)
          : resultObj.response;
      }
      if ("level" in resultObj) {
        return resultObj;
      }
    }
    if ("response" in record && record.response !== undefined) {
      return typeof record.response === "string"
        ? unwrapJsonString(record.response)
        : record.response;
    }
  }

  // OpenAI / chat/completions format (also supported as fallback)
  if (Array.isArray(record.choices) && record.choices.length > 0) {
    const first = record.choices[0] as Record<string, unknown> | undefined;
    const message = first?.message as Record<string, unknown> | undefined;
    const content = message?.content;
    if (typeof content === "string") {
      return unwrapJsonString(content);
    }
    if (content && typeof content === "object") {
      return content;
    }
  }

  // Fallback to result.response if an OpenAI style setting was pointed at a CF wrapper
  if (record.result && typeof record.result === "object") {
    const resultObj = record.result as Record<string, unknown>;
    if ("response" in resultObj && resultObj.response !== undefined) {
      return typeof resultObj.response === "string"
        ? unwrapJsonString(resultObj.response)
        : resultObj.response;
    }
  }

  return undefined;
}
