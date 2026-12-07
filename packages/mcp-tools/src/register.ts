/**
 * Registration of Bitig MCP tools onto an McpServer instance.
 */
import type { StorageProvider } from "@bitig/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerHandoffTool } from "./handoff-tools";
import type { RegisterBitigToolsOptions } from "./options";
import { registerAttachmentTools } from "./tools/attachments";
import { registerCommentTools } from "./tools/comments";
import { createToolContext } from "./tools/context";
import { registerProjectTools } from "./tools/projects";
import { registerRunProfileTools } from "./tools/run-profiles";
import { registerT3Tools } from "./tools/t3";
import { registerTaskTools } from "./tools/tasks";
import { registerWebhookTools } from "./tools/webhooks";
import { registerWorkQueueTools } from "./tools/work-queue";

export * from "./actor";
export * from "./options";

export function registerBitigTools(
  server: McpServer,
  storage: StorageProvider,
  options?: RegisterBitigToolsOptions,
): void {
  const context = createToolContext(server, storage, options);
  registerProjectTools(context);
  registerTaskTools(context);
  registerCommentTools(context);
  registerAttachmentTools(context);
  registerWebhookTools(context);
  registerT3Tools(context);
  registerRunProfileTools(context);
  registerWorkQueueTools(context);
  if (options?.handoffTask) registerHandoffTool(server, options.handoffTask);
}
