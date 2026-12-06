import {
  FeedbackEntrySchema,
  FeedbackFieldsSchema,
  FeedbackFormSchema,
  type FeedbackEntry,
  type FeedbackFields,
  type FeedbackForm,
} from "@bitig/core";
import type {
  FeedbackEntryRecord,
  FeedbackFormRecord,
  InsertFeedbackEntryRecord,
  InsertFeedbackFormRecord,
} from "../schema";

/** Copies a list, or returns `undefined` when it is missing or empty. */
function nonEmptyCopy<T>(values: readonly T[] | null | undefined): T[] | undefined {
  return values !== null && values !== undefined && values.length > 0
    ? [...values]
    : undefined;
}

function assignFormListFields(
  form: FeedbackForm,
  row: FeedbackFormRecord,
  fields: FeedbackFields,
): void {
  const defaultLabels = nonEmptyCopy(row.defaultLabels);
  if (defaultLabels !== undefined) form.defaultLabels = defaultLabels;
  const bannedWords = nonEmptyCopy(row.bannedWords);
  if (bannedWords !== undefined) form.bannedWords = bannedWords;
  const blockedIpHashes = nonEmptyCopy(fields.blockedIpHashes);
  if (blockedIpHashes !== undefined) form.blockedIpHashes = blockedIpHashes;
}

function assignFormScalarFields(form: FeedbackForm, row: FeedbackFormRecord): void {
  if (row.defaultPriority !== null) {
    form.defaultPriority = row.defaultPriority;
  }
  if (row.accentColor !== null) {
    form.accentColor = row.accentColor;
  }
  if (row.lastSubmittedAt !== null) {
    form.lastSubmittedAt = new Date(row.lastSubmittedAt).toISOString();
  }
  if (row.createdBy !== null) {
    form.createdBy = row.createdBy;
  }
}

export function recordToFeedbackForm(row: FeedbackFormRecord): FeedbackForm {
  const fields = FeedbackFieldsSchema.parse(row.fields);
  const form: FeedbackForm = {
    id: row.id,
    orgId: row.orgId,
    projectId: row.projectId,
    publicId: row.publicId,
    name: row.name,
    title: row.title,
    intro: row.intro,
    enabled: row.enabled,
    fields,
    allowedOrigins: Array.isArray(row.allowedOrigins) ? [...row.allowedOrigins] : [],
    turnstile: row.turnstile,
    thankYouText: row.thankYouText,
    submissionCount: row.submissionCount,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
  assignFormListFields(form, row, fields);
  assignFormScalarFields(form, row);
  return FeedbackFormSchema.parse(form);
}

function formFieldsToRecord(form: FeedbackForm): InsertFeedbackFormRecord["fields"] {
  const bannedWords = nonEmptyCopy(form.fields.bannedWords);
  const blockedIpHashes = nonEmptyCopy(form.blockedIpHashes ?? form.fields.blockedIpHashes);
  return {
    email: form.fields.email,
    name: form.fields.name,
    categories: [...form.fields.categories],
    ...(bannedWords !== undefined ? { bannedWords } : {}),
    ...(blockedIpHashes !== undefined ? { blockedIpHashes } : {}),
  };
}

export function feedbackFormToRecord(form: FeedbackForm): InsertFeedbackFormRecord {
  return {
    id: form.id,
    orgId: form.orgId,
    projectId: form.projectId,
    publicId: form.publicId,
    name: form.name,
    title: form.title,
    intro: form.intro,
    enabled: form.enabled,
    fields: formFieldsToRecord(form),
    allowedOrigins: [...form.allowedOrigins],
    turnstile: form.turnstile,
    defaultLabels: nonEmptyCopy(form.defaultLabels) ?? null,
    defaultPriority: form.defaultPriority ?? null,
    thankYouText: form.thankYouText,
    accentColor: form.accentColor ?? null,
    bannedWords: nonEmptyCopy(form.bannedWords) ?? null,
    submissionCount: form.submissionCount,
    lastSubmittedAt:
      form.lastSubmittedAt !== undefined ? Date.parse(form.lastSubmittedAt) : null,
    createdBy: form.createdBy ?? null,
    createdAt: Date.parse(form.createdAt),
    updatedAt: Date.parse(form.updatedAt),
  };
}

function assignEntrySubmitterFields(entry: FeedbackEntry, row: FeedbackEntryRecord): void {
  if (row.category !== null) {
    entry.category = row.category;
  }
  if (row.submitterEmail !== null) {
    entry.submitterEmail = row.submitterEmail;
  }
  if (row.submitterName !== null) {
    entry.submitterName = row.submitterName;
  }
  if (row.pageUrl !== null) {
    entry.pageUrl = row.pageUrl;
  }
}

function assignEntryAuditFields(entry: FeedbackEntry, row: FeedbackEntryRecord): void {
  if (row.ipHash !== null) {
    entry.ipHash = row.ipHash;
  }
  if (row.bodyHash !== null) {
    entry.bodyHash = row.bodyHash;
  }
  if (row.userAgent !== null) {
    entry.userAgent = row.userAgent;
  }
  if (row.reviewedBy !== null) {
    entry.reviewedBy = row.reviewedBy;
  }
  if (row.reviewedAt !== null) {
    entry.reviewedAt = new Date(row.reviewedAt).toISOString();
  }
}

export function recordToFeedbackEntry(row: FeedbackEntryRecord): FeedbackEntry {
  const entry: FeedbackEntry = {
    id: row.id,
    taskId: row.taskId,
    formId: row.formId,
    orgId: row.orgId,
    projectId: row.projectId,
    outcome: row.outcome,
    spamScore: row.spamScore,
    createdAt: new Date(row.createdAt).toISOString(),
  };
  assignEntrySubmitterFields(entry, row);
  assignEntryAuditFields(entry, row);
  return FeedbackEntrySchema.parse(entry);
}

export function feedbackEntryToRecord(entry: FeedbackEntry): InsertFeedbackEntryRecord {
  return {
    id: entry.id,
    taskId: entry.taskId,
    formId: entry.formId,
    orgId: entry.orgId,
    projectId: entry.projectId,
    outcome: entry.outcome,
    category: entry.category ?? null,
    submitterEmail: entry.submitterEmail ?? null,
    submitterName: entry.submitterName ?? null,
    pageUrl: entry.pageUrl ?? null,
    ipHash: entry.ipHash ?? null,
    bodyHash: entry.bodyHash ?? null,
    userAgent: entry.userAgent ?? null,
    spamScore: entry.spamScore,
    reviewedBy: entry.reviewedBy ?? null,
    reviewedAt: entry.reviewedAt !== undefined ? Date.parse(entry.reviewedAt) : null,
    createdAt: Date.parse(entry.createdAt),
  };
}
