import {
  AI_ROUTER_BASE_URL_MAX,
  AI_ROUTER_MODEL_MAX,
  type AiRouterApiStyle,
  AiRouterApiStyleSchema,
  parseOrThrow,
  ValidationError,
} from "@bitig/core";
import { isPrivateOrLoopbackHost } from "./private-host";

export function makeRouterValidationError(path: string, message: string, input?: unknown): never {
  throw new ValidationError("aiRouter", [
    {
      code: "custom",
      path: [path],
      message,
      ...(input !== undefined ? { input } : {}),
    },
  ]);
}

/**
 * Validates an organisation AI router `baseUrl`:
 * - Must be a valid `https://` URL within `AI_ROUTER_BASE_URL_MAX`.
 * - Must not include credentials, query strings, or fragments.
 * - Must not point to a loopback, private, link-local, or internal host.
 */
export function validateAiRouterBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    makeRouterValidationError("baseUrl", "AI router baseUrl is required.", rawUrl);
  }
  if (trimmed.length > AI_ROUTER_BASE_URL_MAX) {
    makeRouterValidationError(
      "baseUrl",
      `AI router baseUrl must be at most ${String(AI_ROUTER_BASE_URL_MAX)} characters.`,
      rawUrl,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    makeRouterValidationError("baseUrl", "AI router baseUrl must be a valid URL.", rawUrl);
  }

  if (parsed.protocol !== "https:") {
    makeRouterValidationError("baseUrl", "AI router baseUrl must use https://.", rawUrl);
  }
  if (parsed.username || parsed.password) {
    makeRouterValidationError(
      "baseUrl",
      "AI router baseUrl must not contain embedded credentials.",
      rawUrl,
    );
  }
  if (parsed.search || parsed.hash) {
    makeRouterValidationError(
      "baseUrl",
      "AI router baseUrl must not contain query parameters or fragments.",
      rawUrl,
    );
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    makeRouterValidationError(
      "baseUrl",
      "AI router baseUrl must not point to a private, loopback, or internal host.",
      rawUrl,
    );
  }

  return trimmed.replace(/\/+$/, "");
}

/**
 * Validates an organisation AI router `model` identifier.
 * Preserves `@` and `/` (e.g. `@cf/cloudflare/clef`) while rejecting path traversal or query characters.
 */
export function validateAiRouterModel(rawModel: string): string {
  const trimmed = rawModel.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    makeRouterValidationError("model", "AI router model is required.", rawModel);
  }
  if (trimmed.length > AI_ROUTER_MODEL_MAX) {
    makeRouterValidationError(
      "model",
      `AI router model must be at most ${String(AI_ROUTER_MODEL_MAX)} characters.`,
      rawModel,
    );
  }
  if (/[\s?#\\]/.test(trimmed)) {
    makeRouterValidationError(
      "model",
      "AI router model must not contain whitespace, '?', '#', or backslashes.",
      rawModel,
    );
  }
  const segments = trimmed.split("/");
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === "..")) {
    makeRouterValidationError(
      "model",
      "AI router model must not contain empty or '..' path segments.",
      rawModel,
    );
  }
  return trimmed;
}

/**
 * Builds the target URL for an AI router call:
 * - `cloudflare-run` / `cloudflare-clef`: appends `<baseUrl>/<model>` directly so `@` and `/` in the model ID are preserved in the URL path.
 * - `openai` / `openai-chat`: appends `/chat/completions` to `<baseUrl>` (unless already ending with `/chat/completions`).
 */
export function buildAiRouterEndpointUrl(
  baseUrl: string,
  model: string,
  apiStyle: AiRouterApiStyle = "cloudflare-run",
): string {
  const validatedBase = validateAiRouterBaseUrl(baseUrl);
  const validatedModel = validateAiRouterModel(model);
  const style = parseOrThrow(AiRouterApiStyleSchema, apiStyle, "buildAiRouterEndpointUrl apiStyle");

  if (style === "cloudflare-run" || style === "cloudflare-clef") {
    return `${validatedBase}/${validatedModel}`;
  }

  if (validatedBase.endsWith("/chat/completions")) {
    return validatedBase;
  }
  return `${validatedBase}/chat/completions`;
}
