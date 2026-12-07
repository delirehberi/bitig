import type { Hono } from "hono";
import { bearerAuth } from "../auth";
import type { AppEnv } from "../index";
import { authFailureGuard, MCP_POLICY, rateLimit, WEBHOOK_POLICY } from "../rate-limit";
import { mcpRouter } from "../routes/mcp";
import { webhookReceiverRouter } from "../routes/webhooks";

/** Token-authenticated endpoints for machines: the webhook receiver and remote MCP. */
export function registerMachineRoutes(app: Hono<AppEnv>): void {
  // Incoming webhook receiver endpoint guarded by secret token in the URL and rate limiting
  app.use("/webhooks/*", rateLimit(WEBHOOK_POLICY));
  app.use("/webhooks/*", authFailureGuard());
  app.route("/webhooks", webhookReceiverRouter);

  // Remote MCP endpoint guarded by Bearer token authentication and rate limiting
  app.use("/mcp", rateLimit(MCP_POLICY));
  app.use("/mcp/*", rateLimit(MCP_POLICY));
  app.use("/mcp", authFailureGuard());
  app.use("/mcp/*", authFailureGuard());
  app.use("/mcp", bearerAuth());
  app.use("/mcp/*", bearerAuth());
  app.route("/mcp", mcpRouter);
}
