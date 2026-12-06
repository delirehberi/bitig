import {
  FeedbackBlockedIpHashSchema,
  IdSchema,
  NotFoundError,
  isFeedbackIpHashBlocked,
  parseOrThrow,
  throwIfAborted,
  type FeedbackForm,
  type OperationOptions,
} from "@bitig/core";
import { getForm } from "./form-queries";
import { updateForm } from "./form-writes";
import type { FeedbackStoreContext } from "./types";

async function requireForm(
  ctx: FeedbackStoreContext,
  formId: string,
  opts: OperationOptions | undefined,
): Promise<FeedbackForm> {
  const form = await getForm(ctx, formId, { value: undefined, opts });
  if (!form) {
    throw new NotFoundError("feedback_form", formId);
  }
  return form;
}

function blockedHashesOf(form: FeedbackForm): readonly string[] {
  return form.blockedIpHashes ?? form.fields.blockedIpHashes ?? [];
}

/** Blocks an `ipHash` on the given form (idempotent). */
export async function blockIpHash(
  ctx: FeedbackStoreContext,
  formId: string,
  ipHash: string,
  opts?: OperationOptions,
): Promise<FeedbackForm> {
  throwIfAborted(opts?.signal);
  const validFormId = parseOrThrow(IdSchema, formId, "blockFeedbackIpHash formId");
  const validIpHash = parseOrThrow(
    FeedbackBlockedIpHashSchema,
    ipHash,
    "blockFeedbackIpHash ipHash",
  );
  const form = await requireForm(ctx, validFormId, opts);
  const existing = blockedHashesOf(form);
  if (existing.includes(validIpHash)) {
    return form;
  }
  return updateForm(
    ctx,
    validFormId,
    { blockedIpHashes: [...existing, validIpHash] },
    { value: undefined, opts },
  );
}

/** Unblocks an `ipHash` on the given form (idempotent). */
export async function unblockIpHash(
  ctx: FeedbackStoreContext,
  formId: string,
  ipHash: string,
  opts?: OperationOptions,
): Promise<FeedbackForm> {
  throwIfAborted(opts?.signal);
  const validFormId = parseOrThrow(IdSchema, formId, "unblockFeedbackIpHash formId");
  const trimmed = ipHash.trim().toLowerCase();
  const form = await requireForm(ctx, validFormId, opts);
  const existing = blockedHashesOf(form);
  if (!existing.some((h) => h.toLowerCase() === trimmed)) {
    return form;
  }
  const next = existing.filter((h) => h.toLowerCase() !== trimmed);
  return updateForm(
    ctx,
    validFormId,
    { blockedIpHashes: next.length > 0 ? next : null },
    { value: undefined, opts },
  );
}

/** Checks whether an `ipHash` is blocked on the given form. */
export async function isIpHashBlocked(
  ctx: FeedbackStoreContext,
  formId: string,
  ipHash: string,
  opts?: OperationOptions,
): Promise<boolean> {
  throwIfAborted(opts?.signal);
  const trimmed = ipHash.trim();
  if (trimmed.length === 0) return false;
  const form = await getForm(ctx, formId, { value: undefined, opts });
  if (!form) return false;
  return isFeedbackIpHashBlocked(form, trimmed);
}
