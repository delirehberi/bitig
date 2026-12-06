/**
 * Applies a validated patch to a FeedbackForm (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import { toTimestamp } from "../../runtime/ids";
import { parseOrThrow } from "../errors";
import { buildFeedbackFields, cloneFeedbackForm } from "./form";
import { FeedbackFormSchema, UpdateFeedbackFormInputSchema } from "./form-schemas";
import type {
  FeedbackFields,
  FeedbackForm,
  ParsedUpdateFeedbackFormInput,
  UpdateFeedbackFormInput,
} from "./types";
import { copyIfDefined, copyNonEmpty, setIfDefined } from "./utils";

/** `undefined` keeps the current list; `null` or empty clears it; otherwise copies the patch. */
function patchList(
  patchValue: readonly string[] | null | undefined,
  current: string[] | undefined,
): string[] | undefined {
  return patchValue === undefined ? current : copyNonEmpty(patchValue);
}

/** `undefined` keeps the current value; `null` clears it; otherwise uses the patch. */
function patchNullable<T>(patchValue: T | null | undefined, current: T | undefined): T | undefined {
  return patchValue === undefined ? current : (patchValue ?? undefined);
}

/**
 * Top-level `blockedIpHashes` wins over `fields.blockedIpHashes`; with neither
 * in the patch the form's current list (top-level, else field-level) is copied.
 */
function resolvePatchedBlockedIpHashes(
  form: FeedbackForm,
  parsed: ParsedUpdateFeedbackFormInput,
): string[] | undefined {
  if (parsed.blockedIpHashes !== undefined) return copyNonEmpty(parsed.blockedIpHashes);
  if (parsed.fields?.blockedIpHashes !== undefined) return copyNonEmpty(parsed.fields.blockedIpHashes);
  const current = form.blockedIpHashes ?? form.fields.blockedIpHashes;
  return current ? [...current] : undefined;
}

function patchFields(
  form: FeedbackForm,
  patchFieldsValue: FeedbackFields | undefined,
  blockedIpHashes: string[] | undefined,
): FeedbackFields {
  if (patchFieldsValue !== undefined) return buildFeedbackFields(patchFieldsValue, blockedIpHashes);
  const fields: FeedbackFields = {
    ...cloneFeedbackForm(form).fields,
    ...(blockedIpHashes !== undefined ? { blockedIpHashes: [...blockedIpHashes] } : {}),
  };
  if (blockedIpHashes === undefined) {
    delete (fields as { blockedIpHashes?: string[] }).blockedIpHashes;
  }
  return fields;
}

function mergeRequiredFormProps(
  form: FeedbackForm,
  parsed: ParsedUpdateFeedbackFormInput,
  fields: FeedbackFields,
  updatedAt: FeedbackForm["updatedAt"],
): FeedbackForm {
  return {
    id: form.id,
    orgId: form.orgId,
    projectId: form.projectId,
    publicId: form.publicId,
    name: parsed.name ?? form.name,
    title: parsed.title ?? form.title,
    intro: parsed.intro ?? form.intro,
    enabled: parsed.enabled ?? form.enabled,
    fields,
    allowedOrigins:
      parsed.allowedOrigins !== undefined ? [...parsed.allowedOrigins] : [...form.allowedOrigins],
    turnstile: parsed.turnstile ?? form.turnstile,
    thankYouText: parsed.thankYouText ?? form.thankYouText,
    submissionCount: form.submissionCount,
    createdAt: form.createdAt,
    updatedAt,
  };
}

export function applyFeedbackFormPatch(
  form: FeedbackForm,
  patch: UpdateFeedbackFormInput,
  now: Date,
): FeedbackForm {
  const parsed = parseOrThrow(UpdateFeedbackFormInputSchema, patch, "updateFeedbackForm");
  const candidate = toTimestamp(now);
  const updatedAt = Date.parse(candidate) >= Date.parse(form.updatedAt) ? candidate : form.updatedAt;

  const blockedIpHashes = resolvePatchedBlockedIpHashes(form, parsed);
  const fields = patchFields(form, parsed.fields, blockedIpHashes);
  const next = mergeRequiredFormProps(form, parsed, fields, updatedAt);

  setIfDefined(next, "defaultLabels", patchList(parsed.defaultLabels, form.defaultLabels));
  setIfDefined(next, "defaultPriority", patchNullable(parsed.defaultPriority, form.defaultPriority));
  setIfDefined(next, "accentColor", patchNullable(parsed.accentColor, form.accentColor));
  setIfDefined(next, "bannedWords", patchList(parsed.bannedWords, form.bannedWords));
  setIfDefined(next, "blockedIpHashes", copyIfDefined(blockedIpHashes));
  setIfDefined(next, "lastSubmittedAt", form.lastSubmittedAt);
  setIfDefined(next, "createdBy", form.createdBy);

  return parseOrThrow(FeedbackFormSchema, next, "updateFeedbackForm result");
}
