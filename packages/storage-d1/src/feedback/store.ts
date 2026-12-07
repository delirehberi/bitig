import type {
  CreateFeedbackFormInput,
  FeedbackEntry,
  FeedbackEntryOutcome,
  FeedbackForm,
  OperationOptions,
  RuntimeDeps,
  UpdateFeedbackFormInput,
} from "@bitig/core";
import {
  findDuplicateEntry,
  getEntry,
  getEntryByTaskId,
  getPendingCount,
  getPendingCountsByFormIds,
  listEntries,
} from "./entry-queries";
import { setEntryOutcome, setEntryOutcomeByTaskId } from "./entry-outcome";
import { createEntry, purgeExpiredEntries } from "./entry-writes";
import { getForm, getFormByPublicId, listForms, lookupFormOrgIdByPublicId } from "./form-queries";
import { createForm, deleteForm, recordFormSubmission, rotatePublicId, updateForm } from "./form-writes";
import { resolveStoreContext, splitStringOrOpts } from "./helpers";
import { blockIpHash, isIpHashBlocked, unblockIpHash } from "./ip-blocks";
import type {
  CreateFeedbackEntryStoreInput,
  D1FeedbackStoreOptions,
  FeedbackDb,
  FeedbackDuplicateEntryInput,
  FeedbackEntryListFilter,
  FeedbackFormListFilter,
  FeedbackStoreContext,
  PurgeFeedbackEntriesOptions,
  SetFeedbackEntryOutcomeOptions,
} from "./types";

/** `orgIdOrOpts` / `newPublicIdOrOpts` overload argument. */
type StringOrOpts = string | OperationOptions;
type Opts = OperationOptions;
type Outcome = FeedbackEntryOutcome;
type OutcomeOpts = SetFeedbackEntryOutcomeOptions;

/** Positional `findDuplicate(formId, ipHash, bodyHash, windowMs?, opts?)` arguments. */
type FindDuplicateArgs = [formId: string, ipHash: string, bodyHash: string, windowMs?: number, opts?: OperationOptions];

/**
 * Worker-only D1 store for project feedback forms (`feedback_forms`) and
 * submission metadata (`feedback_entries`). Scoped by organisation like
 * `D1Storage` and kept separate from `StorageProvider` so Markdown/CLI
 * adapters remain untouched (#BIT-175).
 *
 * Each method delegates to a function in `./form-*`, `./entry-*` or
 * `./ip-blocks`; aliases delegate to their primary method.
 */
export class D1FeedbackStore {
  readonly #ctx: FeedbackStoreContext;

  constructor(
    dbOrOptions: D1Database | FeedbackDb | D1FeedbackStoreOptions,
    orgIdOrDeps?: string | RuntimeDeps,
    maybeDeps?: RuntimeDeps,
  ) {
    this.#ctx = resolveStoreContext(dbOrOptions, orgIdOrDeps, maybeDeps);
  }

  get orgId(): string {
    return this.#ctx.orgId;
  }

  // Public ID lookup -----------------------------------------------------------

  async findFormByPublicId(publicId: string, opts?: Opts): Promise<string | null> {
    return lookupFormOrgIdByPublicId(this.#ctx.db, publicId, opts);
  }

  async findFormOrgId(publicId: string, opts?: Opts): Promise<string | null> {
    return this.findFormByPublicId(publicId, opts);
  }

  // Form CRUD (scoped by organisation) ----------------------------------------

  async createForm(
    input: CreateFeedbackFormInput,
    orgIdOrOpts?: StringOrOpts,
    maybeOpts?: Opts,
  ): Promise<FeedbackForm> {
    return createForm(this.#ctx, input, splitStringOrOpts(orgIdOrOpts, maybeOpts));
  }

  async create(input: CreateFeedbackFormInput, orgIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<FeedbackForm> {
    return this.createForm(input, orgIdOrOpts, maybeOpts);
  }

  async getForm(id: string, orgIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<FeedbackForm | null> {
    return getForm(this.#ctx, id, splitStringOrOpts(orgIdOrOpts, maybeOpts));
  }

  async getFormById(id: string, orgIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<FeedbackForm | null> {
    return this.getForm(id, orgIdOrOpts, maybeOpts);
  }

  async getById(id: string, orgIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<FeedbackForm | null> {
    return this.getForm(id, orgIdOrOpts, maybeOpts);
  }

  async getFormByPublicId(
    publicId: string,
    orgIdOrOpts?: StringOrOpts,
    maybeOpts?: Opts,
  ): Promise<FeedbackForm | null> {
    return getFormByPublicId(this.#ctx, publicId, splitStringOrOpts(orgIdOrOpts, maybeOpts));
  }

  async getByPublicId(publicId: string, orgIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<FeedbackForm | null> {
    return this.getFormByPublicId(publicId, orgIdOrOpts, maybeOpts);
  }

  async listForms(
    filterOrProjectId?: FeedbackFormListFilter,
    orgIdOrOpts?: StringOrOpts,
    maybeOpts?: Opts,
  ): Promise<FeedbackForm[]> {
    return listForms(this.#ctx, filterOrProjectId, splitStringOrOpts(orgIdOrOpts, maybeOpts));
  }

  async getForms(
    filterOrProjectId?: FeedbackFormListFilter,
    orgIdOrOpts?: StringOrOpts,
    maybeOpts?: Opts,
  ): Promise<FeedbackForm[]> {
    return this.listForms(filterOrProjectId, orgIdOrOpts, maybeOpts);
  }

  async listFormsByProject(projectId: string, orgIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<FeedbackForm[]> {
    return this.listForms(projectId, orgIdOrOpts, maybeOpts);
  }

  async updateForm(
    id: string,
    patch: UpdateFeedbackFormInput,
    orgIdOrOpts?: StringOrOpts,
    maybeOpts?: Opts,
  ): Promise<FeedbackForm> {
    return updateForm(this.#ctx, id, patch, splitStringOrOpts(orgIdOrOpts, maybeOpts));
  }

  async update(
    id: string,
    patch: UpdateFeedbackFormInput,
    orgIdOrOpts?: StringOrOpts,
    maybeOpts?: Opts,
  ): Promise<FeedbackForm> {
    return this.updateForm(id, patch, orgIdOrOpts, maybeOpts);
  }

  async deleteForm(id: string, orgIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<void> {
    return deleteForm(this.#ctx, id, splitStringOrOpts(orgIdOrOpts, maybeOpts));
  }

  async delete(id: string, orgIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<void> {
    return this.deleteForm(id, orgIdOrOpts, maybeOpts);
  }

  async rotatePublicId(id: string, newPublicIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<FeedbackForm> {
    return rotatePublicId(this.#ctx, id, splitStringOrOpts(newPublicIdOrOpts, maybeOpts));
  }

  async rotateFormPublicId(id: string, newPublicIdOrOpts?: StringOrOpts, maybeOpts?: Opts): Promise<FeedbackForm> {
    return this.rotatePublicId(id, newPublicIdOrOpts, maybeOpts);
  }

  async recordFormSubmission(id: string, opts?: Opts): Promise<FeedbackForm> {
    return recordFormSubmission(this.#ctx, id, opts);
  }

  async recordSubmission(id: string, opts?: Opts): Promise<FeedbackForm> {
    return this.recordFormSubmission(id, opts);
  }

  /** Blocks an `ipHash` on the given form (idempotent). */
  async blockIpHash(formId: string, ipHash: string, opts?: Opts): Promise<FeedbackForm> {
    return blockIpHash(this.#ctx, formId, ipHash, opts);
  }

  /** Unblocks an `ipHash` on the given form (idempotent). */
  async unblockIpHash(formId: string, ipHash: string, opts?: Opts): Promise<FeedbackForm> {
    return unblockIpHash(this.#ctx, formId, ipHash, opts);
  }

  /** Checks whether an `ipHash` is blocked on the given form. */
  async isIpHashBlocked(formId: string, ipHash: string, opts?: Opts): Promise<boolean> {
    return isIpHashBlocked(this.#ctx, formId, ipHash, opts);
  }

  // Feedback entries -------------------------------------------------------------

  async createEntry(input: CreateFeedbackEntryStoreInput, opts?: Opts): Promise<FeedbackEntry> {
    return createEntry(this.#ctx, input, opts);
  }

  async getEntry(id: string, opts?: Opts): Promise<FeedbackEntry | null> {
    return getEntry(this.#ctx, id, opts);
  }

  async getEntryById(id: string, opts?: Opts): Promise<FeedbackEntry | null> {
    return this.getEntry(id, opts);
  }

  async getEntryByTaskId(taskId: string, opts?: Opts): Promise<FeedbackEntry | null> {
    return getEntryByTaskId(this.#ctx, taskId, opts);
  }

  async getEntryByTask(taskId: string, opts?: Opts): Promise<FeedbackEntry | null> {
    return this.getEntryByTaskId(taskId, opts);
  }

  async listEntries(filter?: FeedbackEntryListFilter, opts?: Opts): Promise<FeedbackEntry[]> {
    return listEntries(this.#ctx, filter, opts);
  }

  async setEntryOutcome(id: string, outcome: Outcome, options?: OutcomeOpts): Promise<FeedbackEntry> {
    return setEntryOutcome(this.#ctx, id, outcome, options);
  }

  async setOutcome(id: string, outcome: Outcome, options?: OutcomeOpts): Promise<FeedbackEntry> {
    return this.setEntryOutcome(id, outcome, options);
  }

  async setEntryOutcomeByTaskId(taskId: string, outcome: Outcome, options?: OutcomeOpts): Promise<FeedbackEntry> {
    return setEntryOutcomeByTaskId(this.#ctx, taskId, outcome, options);
  }

  async setEntryOutcomeByTask(taskId: string, outcome: Outcome, options?: OutcomeOpts): Promise<FeedbackEntry> {
    return this.setEntryOutcomeByTaskId(taskId, outcome, options);
  }

  // Counts, duplicate lookup & purge ---------------------------------------------

  async getPendingCount(formId: string, opts?: Opts): Promise<number> {
    return getPendingCount(this.#ctx, formId, opts);
  }

  async countPendingForForm(formId: string, opts?: Opts): Promise<number> {
    return this.getPendingCount(formId, opts);
  }

  async getPendingCountsByFormIds(formIds?: readonly string[], opts?: Opts): Promise<Map<string, number>> {
    return getPendingCountsByFormIds(this.#ctx, formIds, opts);
  }

  async findDuplicateEntry(input: FeedbackDuplicateEntryInput, opts?: Opts): Promise<FeedbackEntry | null> {
    return findDuplicateEntry(this.#ctx, input, opts);
  }

  async hasDuplicateEntry(input: FeedbackDuplicateEntryInput, opts?: Opts): Promise<boolean> {
    return (await this.findDuplicateEntry(input, opts)) !== null;
  }

  /**
   * Positional form of `findDuplicateEntry`. Declared as a labelled tuple rest
   * so the public call signature `(formId, ipHash, bodyHash, windowMs?, opts?)`
   * is unchanged while satisfying `max-params`.
   */
  async findDuplicate(...args: FindDuplicateArgs): Promise<FeedbackEntry | null> {
    const [formId, ipHash, bodyHash, windowMs, opts] = args;
    return this.findDuplicateEntry({ formId, ipHash, bodyHash, windowMs }, opts);
  }

  /**
   * Purges `rejected` and `spam` feedback entries older than `retentionMs`
   * (defaults to `FEEDBACK_PURGE_RETENTION_MS`, i.e. 30 days).
   * Returns the number of deleted rows.
   */
  async purgeExpiredEntries(options?: PurgeFeedbackEntriesOptions): Promise<number> {
    return purgeExpiredEntries(this.#ctx, options);
  }

  async purgeRejectedAndSpamEntries(options?: PurgeFeedbackEntriesOptions): Promise<number> {
    return this.purgeExpiredEntries(options);
  }
}
