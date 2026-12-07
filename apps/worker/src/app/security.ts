import type { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { parseConfig } from "../config";
import type { AppEnv } from "../index";
import { applyEmbedScriptResourcePolicy, EMBED_SCRIPT_PATH } from "../routes/embed";
import { applyPublicFeedbackSecurityHeaders } from "../routes/feedback";

const CORS_MAX_AGE_SECONDS = 600;

/** Security headers and CORS. Registration order matters: the overrides must precede `secureHeaders`. */
export function registerSecurityHeaders(app: Hono<AppEnv>): void {
  app.use("/f/*", async (c, next) => {
    await next();
    applyPublicFeedbackSecurityHeaders(c);
  });

  app.use(EMBED_SCRIPT_PATH, async (c, next) => {
    await next();
    applyEmbedScriptResourcePolicy(c);
  });

  app.use(
    "*",
    secureHeaders({
      strictTransportSecurity: "max-age=63072000; includeSubDomains",
      referrerPolicy: "no-referrer",
      xFrameOptions: "DENY",
      xContentTypeOptions: "nosniff",
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
      },
    }),
  );

  app.use(
    "/api/*",
    cors({
      // Hono types this context loosely; re-validate env rather than trusting `any`.
      origin: (origin, c) => (parseConfig(c.env).ALLOWED_ORIGINS.includes(origin) ? origin : null),
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      maxAge: CORS_MAX_AGE_SECONDS,
    }),
  );
}
