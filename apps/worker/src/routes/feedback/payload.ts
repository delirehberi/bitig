import type { Context } from "hono";
import type { AppEnv } from "../../index";

// ---------------------------------------------------------------------------
// Public submission request parsing (JSON, form posts, and raw bodies)
// ---------------------------------------------------------------------------

export type ParsedSubmissionBody =
  | { ok: true; raw: Record<string, unknown>; isFormPost: boolean }
  | { ok: false };

const KNOWN_AUXILIARY_FORM_KEYS = new Set([
  "embed",
  "email",
  "name",
  "details",
  "description",
  "url",
  "cf-turnstile-response",
  "turnstileToken",
  "honeypot",
  "website",
  "_hp",
  "timestamp",
  "_ts",
  "signature",
  "_sig",
]);

/** Canonical submission field → accepted raw keys, in priority order. */
const SUBMISSION_FIELD_ALIASES: readonly (readonly [string, readonly string[]])[] = [
  ["title", ["title"]],
  ["body", ["body", "details", "description"]],
  ["category", ["category"]],
  ["submitterEmail", ["submitterEmail", "email"]],
  ["submitterName", ["submitterName", "name"]],
  ["pageUrl", ["pageUrl", "url"]],
];

export function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  return undefined;
}

export function isEmbedParam(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function hasHoneypotValue(raw: Readonly<Record<string, unknown>>): boolean {
  for (const key of ["website", "honeypot", "_hp"]) {
    const value = raw[key];
    if (typeof value === "string" && value.length > 0) {
      return true;
    }
  }
  return false;
}

function isJsonContentType(contentType: string): boolean {
  return contentType.includes("application/json") || contentType.includes("+json");
}

export function isJsonRequest(c: Context<AppEnv>): boolean {
  const contentType = (c.req.header("content-type") ?? "").toLowerCase();
  if (isJsonContentType(contentType)) {
    return true;
  }
  const accept = (c.req.header("accept") ?? "").toLowerCase();
  return accept.includes("application/json") && !accept.includes("text/html");
}

export function normalizeRawSubmissionPayload(
  raw: Readonly<Record<string, unknown>>,
  queryPageUrl: string | undefined,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};

  for (const [field, aliases] of SUBMISSION_FIELD_ALIASES) {
    const alias = aliases.find((key) => key in raw);
    if (alias !== undefined) {
      normalized[field] = raw[alias];
    }
  }
  if (!("pageUrl" in normalized) && queryPageUrl !== undefined && queryPageUrl.trim().length > 0) {
    normalized.pageUrl = queryPageUrl;
  }

  for (const [key, value] of Object.entries(raw)) {
    if (!(key in normalized) && !KNOWN_AUXILIARY_FORM_KEYS.has(key)) {
      normalized[key] = value;
    }
  }

  return normalized;
}

function asPlainObject(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

async function parseJsonSubmissionBody(c: Context<AppEnv>): Promise<ParsedSubmissionBody> {
  try {
    const parsed = asPlainObject(await c.req.json());
    return parsed ? { ok: true, raw: parsed, isFormPost: false } : { ok: false };
  } catch {
    return { ok: false };
  }
}

async function parseFormSubmissionBody(c: Context<AppEnv>): Promise<ParsedSubmissionBody> {
  try {
    const body = await c.req.parseBody();
    const raw: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(body)) {
      if (typeof val === "string") {
        raw[key] = val;
      }
    }
    return { ok: true, raw, isFormPost: true };
  } catch {
    return { ok: false };
  }
}

function parseTextSubmissionBody(text: string): ParsedSubmissionBody {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    const parsed = asPlainObject(JSON.parse(trimmed));
    return parsed ? { ok: true, raw: parsed, isFormPost: false } : { ok: false };
  }
  const params = new URLSearchParams(text);
  const raw: Record<string, unknown> = {};
  for (const [key, value] of params.entries()) {
    raw[key] = value;
  }
  return { ok: true, raw, isFormPost: true };
}

export async function parsePublicSubmissionBody(
  c: Context<AppEnv>,
): Promise<ParsedSubmissionBody> {
  const contentType = (c.req.header("content-type") ?? "").toLowerCase();

  if (isJsonContentType(contentType)) {
    return parseJsonSubmissionBody(c);
  }

  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    return parseFormSubmissionBody(c);
  }

  try {
    return parseTextSubmissionBody(await c.req.text());
  } catch {
    return { ok: false };
  }
}
