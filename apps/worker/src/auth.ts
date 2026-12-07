import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./index";

export { apiAuth } from "./auth/api-auth";
export { ForbiddenRoleError } from "./auth/errors";
export { bearerAuth } from "./auth/mcp-auth";

const HTTP_FORBIDDEN = 403;

export function requireAdmin(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get("user");
    if (user?.platformRole !== "admin") {
      return c.json({ error: "forbidden", message: "Platform admin access required" }, HTTP_FORBIDDEN);
    }
    return next();
  };
}
