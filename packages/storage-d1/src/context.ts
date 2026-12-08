import { eq, inArray } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import type { RuntimeDeps } from "@bitig/core";
import type { AttachmentBlobStore } from "./blob-store";
import * as schema from "./schema";
import { projects, tasks } from "./schema";

export interface D1Context {
  readonly db: DrizzleD1Database<typeof schema>;
  readonly bucket: AttachmentBlobStore;
  readonly deps: RuntimeDeps;
  readonly orgId: string;
}

function isD1Database(db: unknown): db is D1Database {
  return typeof db === "object" && db !== null && "prepare" in db && typeof db.prepare === "function";
}

export function toDrizzle(db: D1Database | DrizzleD1Database<typeof schema>): DrizzleD1Database<typeof schema> {
  return isD1Database(db) ? drizzle(db, { schema }) : db;
}

/** All that reading the organisation's tasks needs. */
export type D1ReadContext = Pick<D1Context, "db" | "orgId">;

export function orgProjectIds(ctx: D1ReadContext) {
  return ctx.db.select({ id: projects.id }).from(projects).where(eq(projects.orgId, ctx.orgId));
}

export function orgTaskIds(ctx: D1Context) {
  return ctx.db
    .select({ id: tasks.id })
    .from(tasks)
    .where(inArray(tasks.projectId, orgProjectIds(ctx)));
}

export async function ignoreMissingTable(query: Promise<unknown>): Promise<void> {
  try {
    await query;
  } catch (err) {
    const message =
      err instanceof Error ? `${err.message} ${err.cause instanceof Error ? err.cause.message : ""}` : String(err);
    if (message.includes("no such table")) return;
    throw err;
  }
}
