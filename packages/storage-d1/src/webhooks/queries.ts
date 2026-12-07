import { and, eq, inArray, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
  IdSchema,
  WebhookFilterSchema,
  WebhookTokenSchema,
  cloneWebhook,
  compareWebhooks,
  parseOrThrow,
  throwIfAborted,
  type OperationOptions,
  type Webhook,
  type WebhookFilter,
} from "@bitig/core";
import { orgProjectIds, toDrizzle, type D1Context } from "../context";
import type * as schema from "../schema";
import { projects, webhooks, type WebhookRecord } from "../schema";
import { recordToWebhook } from "./records";

export function findWebhookRow(ctx: D1Context, match: SQL): Promise<WebhookRecord | undefined> {
  return ctx.db
    .select()
    .from(webhooks)
    .where(and(match, inArray(webhooks.projectId, orgProjectIds(ctx))))
    .get();
}

export async function getWebhooks(ctx: D1Context, filter?: WebhookFilter, opts?: OperationOptions): Promise<Webhook[]> {
  throwIfAborted(opts?.signal);
  const parsedFilter = filter === undefined ? undefined : parseOrThrow(WebhookFilterSchema, filter, "getWebhooks");
  const inOrg = inArray(webhooks.projectId, orgProjectIds(ctx));
  const scope =
    parsedFilter?.projectId === undefined ? inOrg : and(eq(webhooks.projectId, parsedFilter.projectId), inOrg);
  const rows = await ctx.db.select().from(webhooks).where(scope).all();
  throwIfAborted(opts?.signal);
  return rows.map(recordToWebhook).sort(compareWebhooks).map(cloneWebhook);
}

async function getMatching(ctx: D1Context, match: SQL, opts?: OperationOptions): Promise<Webhook | null> {
  const row = await findWebhookRow(ctx, match);
  throwIfAborted(opts?.signal);
  if (!row) return null;
  return cloneWebhook(recordToWebhook(row));
}

export async function getWebhook(ctx: D1Context, id: string, opts?: OperationOptions): Promise<Webhook | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getWebhook");
  return getMatching(ctx, eq(webhooks.id, validId), opts);
}

export async function getWebhookByToken(
  ctx: D1Context,
  token: string,
  opts?: OperationOptions,
): Promise<Webhook | null> {
  throwIfAborted(opts?.signal);
  const validToken = parseOrThrow(WebhookTokenSchema, token, "getWebhookByToken");
  return getMatching(ctx, eq(webhooks.token, validToken), opts);
}

/** The organisation that owns the webhook with this token, across all organisations. */
export async function findOwningOrgId(ctx: D1Context, token: string, opts?: OperationOptions): Promise<string | null> {
  throwIfAborted(opts?.signal);
  const validToken = parseOrThrow(WebhookTokenSchema, token, "findWebhookOrgId");
  const row = await ctx.db
    .select({ orgId: projects.orgId })
    .from(webhooks)
    .innerJoin(projects, eq(webhooks.projectId, projects.id))
    .where(eq(webhooks.token, validToken))
    .get();
  throwIfAborted(opts?.signal);
  return row?.orgId ?? null;
}

export async function findWebhookOrgId(
  dbInput: D1Database | DrizzleD1Database<typeof schema>,
  token: string,
): Promise<string | null> {
  const parsed = WebhookTokenSchema.safeParse(token);
  if (!parsed.success) return null;
  const db = toDrizzle(dbInput);
  const webhookRow = await db
    .select({ projectId: webhooks.projectId })
    .from(webhooks)
    .where(eq(webhooks.token, parsed.data))
    .get();
  if (!webhookRow) return null;
  const projectRow = await db
    .select({ orgId: projects.orgId })
    .from(projects)
    .where(eq(projects.id, webhookRow.projectId))
    .get();
  return projectRow?.orgId ?? null;
}
