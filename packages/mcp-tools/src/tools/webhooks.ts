/**
 * Webhook tools: list, create, update and delete incoming webhooks.
 */
import {
  CreateWebhookInputSchema,
  IdSchema,
  TaskPrioritySchema,
  WebhookMappingSchema,
  WebhookNameSchema,
  WebhookProviderSchema,
  resolveProjectRef,
} from "@bitig/core";
import { z } from "zod";
import { formatSuccessResult } from "../errors";
import { runTool, type ToolContext } from "./context";
import { PROJECT_REF, WEBHOOK_MAPPING_DESCRIPTION } from "./schemas";

function registerListWebhooks({ server, storage }: ToolContext): void {
  server.registerTool(
    "list_webhooks",
    {
      description: "List incoming webhooks, optionally filtered by project ID or key",
      annotations: { readOnlyHint: true },
      inputSchema: { projectId: PROJECT_REF.optional() },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const projectId =
          args.projectId === undefined ? undefined : await resolveProjectRef(storage, args.projectId, opts);
        return formatSuccessResult(
          await storage.getWebhooks(projectId === undefined ? undefined : { projectId }, opts),
        );
      }),
  );
}

function registerCreateWebhook({ server, storage }: ToolContext): void {
  server.registerTool(
    "create_webhook",
    {
      description:
        "Create an incoming webhook endpoint for a project. Returns the webhook including its secret token for POST /webhooks/<token>.",
      inputSchema: {
        projectId: PROJECT_REF,
        name: WebhookNameSchema,
        provider: WebhookProviderSchema.optional().describe("generic (default), sentry, jira, or github"),
        enabled: z.boolean().optional(),
        mapping: WebhookMappingSchema.optional().describe(WEBHOOK_MAPPING_DESCRIPTION),
        defaultPriority: TaskPrioritySchema.optional(),
        defaultLabels: z.array(z.string()).optional(),
        skipPendingFeedback: z
          .boolean()
          .optional()
          .describe("When true, skips pending feedback tasks for this webhook"),
      },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const projectId = await resolveProjectRef(storage, args.projectId, opts);
        const parsed = CreateWebhookInputSchema.parse({ ...args, projectId });
        return formatSuccessResult(await storage.createWebhook(parsed, opts));
      }),
  );
}

function registerUpdateWebhook({ server, storage }: ToolContext): void {
  server.registerTool(
    "update_webhook",
    {
      description:
        "Update a webhook's configuration, field mapping, enabled state, or rotate its secret token (regenerateToken: true)",
      inputSchema: {
        id: IdSchema,
        projectId: PROJECT_REF.optional(),
        name: WebhookNameSchema.optional(),
        provider: WebhookProviderSchema.optional(),
        enabled: z.boolean().optional(),
        mapping: WebhookMappingSchema.nullable().optional().describe(WEBHOOK_MAPPING_DESCRIPTION),
        defaultPriority: TaskPrioritySchema.nullable().optional(),
        defaultLabels: z.array(z.string()).nullable().optional(),
        skipPendingFeedback: z
          .boolean()
          .nullable()
          .optional()
          .describe("Set true to skip pending feedback tasks; false or null to clear"),
        regenerateToken: z.boolean().optional().describe("Set true to rotate the secret token"),
      },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const { id, projectId: projectRef, ...rest } = args;
        const patch =
          projectRef === undefined ? rest : { ...rest, projectId: await resolveProjectRef(storage, projectRef, opts) };
        return formatSuccessResult(await storage.updateWebhook(id, patch, opts));
      }),
  );
}

function registerDeleteWebhook({ server, storage }: ToolContext): void {
  server.registerTool(
    "delete_webhook",
    {
      description: "Permanently delete a webhook by its ID",
      annotations: { destructiveHint: true },
      inputSchema: { id: IdSchema },
    },
    (args, extra) =>
      runTool(async () => {
        await storage.deleteWebhook(args.id, { signal: extra.signal });
        return formatSuccessResult({ success: true, deletedWebhookId: args.id });
      }),
  );
}

export function registerWebhookTools(context: ToolContext): void {
  registerListWebhooks(context);
  registerCreateWebhook(context);
  registerUpdateWebhook(context);
  registerDeleteWebhook(context);
}
