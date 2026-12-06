import type { DrizzleD1Database } from "drizzle-orm/d1";
import type {
  CreateFeedbackEntryInput,
  FeedbackEntryOutcome,
  OperationOptions,
  RuntimeDeps,
} from "@bitig/core";
import type * as schema from "../schema";

/** Drizzle handle over the D1 schema used by the feedback store. */
export type FeedbackDb = DrizzleD1Database<typeof schema>;

export interface D1FeedbackStoreOptions {
  readonly db: D1Database | DrizzleD1Database<typeof schema>;
  readonly orgId?: string | undefined;
  readonly deps?: RuntimeDeps | undefined;
}

export interface SetFeedbackEntryOutcomeOptions extends OperationOptions {
  readonly reviewedBy?: string | null | undefined;
  readonly reviewedAt?: Date | string | number | undefined;
  readonly clearTaskId?: boolean | undefined;
}

/** Resolved, validated state shared by every feedback query/write helper. */
export interface FeedbackStoreContext {
  readonly db: FeedbackDb;
  readonly deps: RuntimeDeps;
  readonly orgId: string;
}

/**
 * Normalised form of the `(stringArg?, opts?)` overloads used by the store
 * (`orgIdOrOpts`, `newPublicIdOrOpts`).
 */
export interface StringOrOptsArgs {
  readonly value: string | undefined;
  readonly opts: OperationOptions | undefined;
}

export type FeedbackFormListFilter =
  | string
  | { projectId?: string | undefined; orgId?: string | undefined };

export type CreateFeedbackEntryStoreInput = Omit<
  CreateFeedbackEntryInput,
  "orgId" | "projectId"
> & {
  orgId?: string | undefined;
  projectId?: string | undefined;
};

export interface FeedbackEntryListFilter {
  formId?: string | undefined;
  projectId?: string | undefined;
  outcome?: FeedbackEntryOutcome | undefined;
}

export interface FeedbackDuplicateEntryInput {
  formId?: string | undefined;
  ipHash: string;
  bodyHash: string;
  windowMs?: number | undefined;
  now?: Date | number | string | undefined;
}

export interface PurgeFeedbackEntriesOptions {
  now?: Date | number | string | undefined;
  retentionMs?: number | undefined;
  allOrganisations?: boolean | undefined;
  signal?: AbortSignal | undefined;
}
