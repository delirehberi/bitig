import type { Context, ValidationTargets } from "hono";
import type { AppEnv } from "../index";

export const HTTP_CREATED = 201;
export const HTTP_BAD_REQUEST = 400;

/** The person or agent named by the request headers, when either is present. */
export function headerActor(c: Context<AppEnv>): string | undefined {
  return c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent");
}

/** The shared `zValidator` failure response. */
export function rejectInvalid(
  result: { success: boolean; error?: { issues: unknown }; target?: keyof ValidationTargets },
  c: Context,
) {
  if (!result.success) {
    return c.json({ error: "validation_error", details: result.error?.issues }, HTTP_BAD_REQUEST);
  }
  return undefined;
}
