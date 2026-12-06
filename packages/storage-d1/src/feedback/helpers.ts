import { drizzle } from "drizzle-orm/d1";
import {
  DEFAULT_ORGANISATION_ID,
  IdSchema,
  ValidationError,
  defaultRuntimeDeps,
  generateFeedbackPublicId,
  parseOrThrow,
  type FeedbackEntry,
  type FeedbackForm,
  type OperationOptions,
  type RuntimeDeps,
} from "@bitig/core";
import * as schema from "../schema";
import type {
  D1FeedbackStoreOptions,
  FeedbackDb,
  FeedbackStoreContext,
  StringOrOptsArgs,
} from "./types";

export const PUBLIC_ID_COLLISION_MAX_RETRIES = 5;

const STORE_ORG_ID_CONTEXT = "D1FeedbackStore orgId";

export function isD1Database(db: unknown): db is D1Database {
  return (
    typeof db === "object" &&
    db !== null &&
    "prepare" in db &&
    typeof db.prepare === "function"
  );
}

export function toFeedbackDb(db: D1Database | FeedbackDb): FeedbackDb {
  return isD1Database(db) ? drizzle(db, { schema }) : db;
}

function contextFromOptions(options: D1FeedbackStoreOptions): FeedbackStoreContext {
  return {
    db: toFeedbackDb(options.db),
    orgId:
      options.orgId !== undefined
        ? parseOrThrow(IdSchema, options.orgId, STORE_ORG_ID_CONTEXT)
        : DEFAULT_ORGANISATION_ID,
    deps: options.deps ?? defaultRuntimeDeps,
  };
}

function contextFromPositional(
  db: FeedbackDb,
  orgIdOrDeps?: string | RuntimeDeps,
  maybeDeps?: RuntimeDeps,
): FeedbackStoreContext {
  if (typeof orgIdOrDeps === "string") {
    return {
      db,
      orgId: parseOrThrow(IdSchema, orgIdOrDeps, STORE_ORG_ID_CONTEXT),
      deps: maybeDeps ?? defaultRuntimeDeps,
    };
  }
  return {
    db,
    orgId: DEFAULT_ORGANISATION_ID,
    deps: orgIdOrDeps ?? maybeDeps ?? defaultRuntimeDeps,
  };
}

/** Resolves the `D1FeedbackStore` constructor overloads into a context. */
export function resolveStoreContext(
  dbOrOptions: D1Database | FeedbackDb | D1FeedbackStoreOptions,
  orgIdOrDeps?: string | RuntimeDeps,
  maybeDeps?: RuntimeDeps,
): FeedbackStoreContext {
  if ("db" in dbOrOptions) {
    return contextFromOptions(dbOrOptions);
  }
  return contextFromPositional(toFeedbackDb(dbOrOptions), orgIdOrDeps, maybeDeps);
}

/** Splits a `(string | OperationOptions, OperationOptions?)` overload pair. */
export function splitStringOrOpts(
  valueOrOpts?: string | OperationOptions,
  maybeOpts?: OperationOptions,
): StringOrOptsArgs {
  if (typeof valueOrOpts === "string") {
    return { value: valueOrOpts, opts: maybeOpts };
  }
  return { value: undefined, opts: valueOrOpts };
}

export function resolveOrgId(
  ctx: FeedbackStoreContext,
  orgId: string | undefined,
  context: string,
): string {
  if (orgId === undefined) return ctx.orgId;
  return parseOrThrow(IdSchema, orgId, context);
}

export function generateDistinctPublicId(
  deps: RuntimeDeps,
  avoidPublicId?: string,
  attempt = 0,
): string {
  const raw = deps.generateId().replaceAll("-", "");
  // Combine prefix + suffix of the 32-char UUID hex so both random UUIDv7
  // and sequential test ID generators (which increment the last 12 chars)
  // yield distinct 24-char URL-safe public IDs.
  let candidate =
    raw.length >= 24 ? `${raw.slice(0, 12)}${raw.slice(-12)}` : generateFeedbackPublicId(deps);
  if (avoidPublicId !== undefined && candidate === avoidPublicId) {
    const suffix = (attempt + 1).toString(36).padStart(2, "0");
    candidate = `${candidate.slice(0, Math.max(16, candidate.length - suffix.length))}${suffix}`;
  }
  return candidate;
}

export function isPublicIdConflict(err: unknown): boolean {
  for (
    let current: unknown = err, depth = 0;
    current instanceof Error && depth < 5;
    current = current.cause, depth++
  ) {
    const msg = current.message;
    if (
      msg.includes("UNIQUE constraint failed: feedback_forms.public_id") ||
      msg.includes("feedback_forms_public_id_unique")
    ) {
      return true;
    }
  }
  return false;
}

export function throwCustomValidation(
  context: string,
  field: string,
  message: string,
  input: unknown,
): never {
  throw new ValidationError(context, [
    { code: "custom", path: [field], message, input },
  ]);
}

/** Converts an optional `now` override into epoch milliseconds. */
export function resolveNowMs(
  deps: RuntimeDeps,
  now: Date | number | string | undefined,
): number {
  if (now === undefined) return deps.clock().getTime();
  if (typeof now === "number") return now;
  if (now instanceof Date) return now.getTime();
  return Date.parse(now);
}

export function compareFeedbackForms(a: FeedbackForm, b: FeedbackForm): number {
  return (
    Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id)
  );
}

export function compareFeedbackEntries(a: FeedbackEntry, b: FeedbackEntry): number {
  return (
    Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id)
  );
}
