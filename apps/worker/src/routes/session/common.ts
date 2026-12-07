import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { sessionsEnabled } from "../../session";

const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVICE_UNAVAILABLE = 503;

/** Sign-in routes answer 503 until the session secret is configured. */
export function sessionsUnavailable(c: Context<AppEnv>) {
  if (sessionsEnabled(c.get("config"))) return undefined;
  return c.json(
    { error: "sessions_not_configured", message: "SESSION_SECRET is not set on the Worker" },
    HTTP_SERVICE_UNAVAILABLE,
  );
}

export function tooManyRequests(c: Context<AppEnv>, resetSeconds: number) {
  c.header("Retry-After", String(resetSeconds));
  return c.json(
    { error: "too_many_requests", message: "Rate limit exceeded. Please try again later." },
    HTTP_TOO_MANY_REQUESTS,
  );
}
