/**
 * FeedbackForm builders & helpers (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import { defaultRuntimeDeps, toTimestamp, type RuntimeDeps } from "../../runtime/ids";
import { parseOrThrow } from "../errors";
import { IdSchema } from "../schemas";
import { CreateFeedbackFormInputSchema, FeedbackFormSchema } from "./form-schemas";
import type {
  CreateFeedbackFormInput,
  FeedbackBlockedIpConfig,
  FeedbackFields,
  FeedbackForm,
  ParsedCreateFeedbackFormInput,
} from "./types";
import { copyIfDefined, copyNonEmpty, setIfDefined } from "./utils";

/**
 * Generates a URL-safe random public ID (32 hex chars from a UUIDv7 pair) using `RuntimeDeps`.
 */
export function generateFeedbackPublicId(deps: RuntimeDeps = defaultRuntimeDeps): string {
  const partA = deps.generateId().replaceAll("-", "");
  return partA.slice(0, 24);
}

/**
 * Returns true if the given `ipHash` is in the form's blocked IP hashes list.
 */
export function isFeedbackIpHashBlocked(
  form: FeedbackBlockedIpConfig,
  ipHash: string | undefined,
): boolean {
  if (!ipHash) return false;
  const trimmed = ipHash.trim().toLowerCase();
  if (trimmed.length === 0) return false;
  const topLevel = form.blockedIpHashes ?? [];
  const fieldLevel = form.fields?.blockedIpHashes ?? [];
  return (
    topLevel.some((h) => h.toLowerCase() === trimmed) ||
    fieldLevel.some((h) => h.toLowerCase() === trimmed)
  );
}

export function cloneFeedbackForm(form: FeedbackForm): FeedbackForm {
  const copy: FeedbackForm = {
    ...form,
    fields: {
      email: form.fields.email,
      name: form.fields.name,
      categories: [...form.fields.categories],
      ...(form.fields.bannedWords !== undefined
        ? { bannedWords: [...form.fields.bannedWords] }
        : {}),
      ...(form.fields.blockedIpHashes !== undefined
        ? { blockedIpHashes: [...form.fields.blockedIpHashes] }
        : {}),
    },
    allowedOrigins: [...form.allowedOrigins],
  };
  if (form.defaultLabels !== undefined) copy.defaultLabels = [...form.defaultLabels];
  if (form.bannedWords !== undefined) copy.bannedWords = [...form.bannedWords];
  if (form.blockedIpHashes !== undefined) copy.blockedIpHashes = [...form.blockedIpHashes];
  return copy;
}

/**
 * Copies validated field toggles, dropping empty `bannedWords` and setting
 * `blockedIpHashes` from the resolved list (kept even when empty).
 * Module-internal: shared with `applyFeedbackFormPatch`.
 */
export function buildFeedbackFields(
  fields: FeedbackFields,
  blockedIpHashes: readonly string[] | undefined,
): FeedbackFields {
  const bannedWords = copyNonEmpty(fields.bannedWords);
  return {
    email: fields.email,
    name: fields.name,
    categories: [...fields.categories],
    ...(bannedWords !== undefined ? { bannedWords } : {}),
    ...(blockedIpHashes !== undefined ? { blockedIpHashes: [...blockedIpHashes] } : {}),
  };
}

/** Field-level and top-level blocked IP hashes, de-duplicated; `undefined` when none. */
function mergeCreateBlockedIpHashes(parsed: ParsedCreateFeedbackFormInput): string[] | undefined {
  const merged = [...(parsed.fields.blockedIpHashes ?? []), ...(parsed.blockedIpHashes ?? [])];
  return merged.length > 0 ? [...new Set(merged)] : undefined;
}

export function buildFeedbackForm(
  input: CreateFeedbackFormInput,
  orgId: string,
  deps: RuntimeDeps = defaultRuntimeDeps,
): FeedbackForm {
  const validOrgId = parseOrThrow(IdSchema, orgId, "createFeedbackForm orgId");
  const parsed = parseOrThrow(CreateFeedbackFormInputSchema, input, "createFeedbackForm");
  const now = toTimestamp(deps.clock());
  const uniqueBlockedIpHashes = mergeCreateBlockedIpHashes(parsed);

  const form: FeedbackForm = {
    id: parsed.id ?? deps.generateId(),
    orgId: parsed.orgId ?? validOrgId,
    projectId: parsed.projectId,
    publicId: parsed.publicId ?? generateFeedbackPublicId(deps),
    name: parsed.name,
    title: parsed.title ?? parsed.name,
    intro: parsed.intro,
    enabled: parsed.enabled,
    fields: buildFeedbackFields(parsed.fields, uniqueBlockedIpHashes),
    allowedOrigins: [...parsed.allowedOrigins],
    turnstile: parsed.turnstile,
    thankYouText: parsed.thankYouText,
    submissionCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  setIfDefined(form, "defaultLabels", copyNonEmpty(parsed.defaultLabels));
  setIfDefined(form, "defaultPriority", parsed.defaultPriority);
  setIfDefined(form, "accentColor", parsed.accentColor);
  setIfDefined(form, "bannedWords", copyNonEmpty(parsed.bannedWords));
  setIfDefined(form, "blockedIpHashes", copyIfDefined(uniqueBlockedIpHashes));
  setIfDefined(form, "createdBy", parsed.createdBy);

  return parseOrThrow(FeedbackFormSchema, form, "createFeedbackForm result");
}
