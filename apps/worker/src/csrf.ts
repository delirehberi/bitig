import type { HonoRequest, MiddlewareHandler } from "hono";
import type { AppEnv } from "./index";

const HTTP_FORBIDDEN = 403;
const MUTATING_METHODS = new Set(["POST", "PATCH", "DELETE", "PUT"]);

const FORM_CONTENT_TYPES = ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"];

function refererRejection(referer: string, isTrusted: (origin: string) => boolean): string | undefined {
  try {
    return isTrusted(new URL(referer).origin) ? undefined : "Cross-site request blocked: referer not allowed";
  } catch {
    return "Invalid referer header";
  }
}

/** Used when neither Origin nor Referer is present: Sec-Fetch-Site, then Content-Type. */
function headerlessRejection(secFetchSite: string | undefined, contentType: string | undefined): string | undefined {
  if (secFetchSite === "cross-site") return "Cross-site request blocked";
  // Simple HTML form submissions that bypass preflights use these content-types
  const type = contentType?.toLowerCase();
  const isFormContent = type !== undefined && FORM_CONTENT_TYPES.some((form) => type.includes(form));
  return isFormContent ? "Form-encoded cross-site requests are not permitted" : undefined;
}

/** Why a mutating request must be refused, or `undefined` when it may proceed. */
function crossSiteRejection(req: HonoRequest, allowedOrigins: readonly string[]): string | undefined {
  const selfOrigin = new URL(req.url).origin;
  const isTrusted = (origin: string) => origin === selfOrigin || allowedOrigins.includes(origin);

  const origin = req.header("origin");
  if (origin) return isTrusted(origin) ? undefined : "Cross-site request blocked: origin not allowed";

  const referer = req.header("referer");
  if (referer) return refererRejection(referer, isTrusted);

  return headerlessRejection(req.header("sec-fetch-site"), req.header("content-type"));
}

export function csrfProtection(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!MUTATING_METHODS.has(c.req.method.toUpperCase())) {
      return next();
    }
    const message = crossSiteRejection(c.req, c.get("config").ALLOWED_ORIGINS);
    if (message !== undefined) {
      return c.json({ error: "forbidden", message }, HTTP_FORBIDDEN);
    }
    return next();
  };
}
