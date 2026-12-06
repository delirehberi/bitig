import { normalizeAllowedOrigin, type FeedbackForm } from "@bitig/core";
import type { Context } from "hono";
import type { AppEnv } from "../../index";

// ---------------------------------------------------------------------------
// Public /f/* CSP and Framing Headers
// ---------------------------------------------------------------------------

function normalizeOriginList(origins: readonly string[]): string[] {
  const normalizedOrigins: string[] = [];
  for (const raw of origins) {
    const normalized = normalizeAllowedOrigin(raw);
    if (normalized !== null && !normalizedOrigins.includes(normalized)) {
      normalizedOrigins.push(normalized);
    }
  }
  return normalizedOrigins;
}

/**
 * Builds the `Content-Security-Policy` header value for `/f/*` routes:
 * - Replaces the global `frame-ancestors 'none'` with `frame-ancestors` built
 *   from the form's normalized `allowedOrigins` (or `'none'` when empty).
 * - Allows `https://challenges.cloudflare.com` for Cloudflare Turnstile.
 */
export function buildPublicFeedbackCsp(allowedOrigins?: readonly string[]): string {
  const normalizedOrigins = normalizeOriginList(allowedOrigins ?? []);
  const frameAncestors =
    normalizedOrigins.length > 0 ? normalizedOrigins.join(" ") : "'none'";

  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");
}

/**
 * Replaces the global `X-Frame-Options: DENY` and `frame-ancestors 'none'` on
 * `/f/*` responses with the form-specific `Content-Security-Policy`.
 */
export function applyPublicFeedbackSecurityHeaders(
  c: Pick<Context<AppEnv>, "res" | "get">,
): void {
  c.res.headers.delete("X-Frame-Options");
  const allowedOrigins = c.get("feedbackAllowedOrigins");
  c.res.headers.set("Content-Security-Policy", buildPublicFeedbackCsp(allowedOrigins));
}

// ---------------------------------------------------------------------------
// Origin Check (#BIT-178)
// ---------------------------------------------------------------------------

function normalizeHeaderOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  return normalizeAllowedOrigin(trimmed) ?? "invalid";
}

function extractRequestSourceOrigin(c: Context<AppEnv>): string | null {
  const originHeader = c.req.header("origin")?.trim();
  if (originHeader && originHeader.length > 0) {
    if (originHeader.toLowerCase() === "null") {
      return "null";
    }
    return normalizeAllowedOrigin(originHeader) ?? "invalid";
  }
  return normalizeHeaderOrigin(c.req.header("referer"));
}

function isEmbedOriginAllowed(
  form: FeedbackForm,
  sourceOrigin: string | null,
  hostOrigin: string | null,
): boolean {
  if (sourceOrigin === null || sourceOrigin === "null" || sourceOrigin === "invalid") {
    return false;
  }
  if (hostOrigin !== null && sourceOrigin === hostOrigin) {
    return true;
  }
  return new Set(normalizeOriginList(form.allowedOrigins)).has(sourceOrigin);
}

function isDirectOriginAllowed(
  c: Context<AppEnv>,
  sourceOrigin: string | null,
  hostOrigin: string | null,
): boolean {
  if (sourceOrigin !== null) {
    return hostOrigin !== null && sourceOrigin === hostOrigin;
  }
  const secFetchSite = c.req.header("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === undefined || secFetchSite.length === 0) {
    return true;
  }
  return secFetchSite === "same-origin" || secFetchSite === "none";
}

/**
 * Verifies the request origin on `POST /f/:publicId`:
 * - Embeds (`embed === true`) come from the iframe, which runs on the Bitig host, so the Bitig origin is
 *   accepted. Other origins must match one of the form's `allowedOrigins`. Which sites may frame the form is
 *   enforced separately by `frame-ancestors`, so a forged cross-site POST (which carries the attacker's
 *   `Origin`) is still refused.
 * - Direct posts (`embed === false`) must come from the Bitig host.
 */
export function checkFeedbackOrigin(
  c: Context<AppEnv>,
  form: FeedbackForm,
  embed: boolean,
): boolean {
  const sourceOrigin = extractRequestSourceOrigin(c);
  const hostOrigin = normalizeAllowedOrigin(new URL(c.req.url).origin);
  if (embed) {
    return isEmbedOriginAllowed(form, sourceOrigin, hostOrigin);
  }
  return isDirectOriginAllowed(c, sourceOrigin, hostOrigin);
}
