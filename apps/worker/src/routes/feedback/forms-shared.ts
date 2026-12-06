import type { FeedbackForm } from "@bitig/core";
import type { D1FeedbackStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnv } from "../../index";
import { HTTP_CREATED } from "./constants";
import { actorOption, createScopedFeedbackStore, resolveFeedbackActor } from "./context";
import { formatFeedbackFormResponse, type FeedbackFormResponse } from "./format";
import type { CreateProjectFeedbackFormBodySchema } from "./validation";

type CreateFormBody = z.output<typeof CreateProjectFeedbackFormBodySchema>;

/** Formats `forms` with their pending entry counts (one batched count query). */
export async function formatFormList(
  c: Context<AppEnv>,
  store: D1FeedbackStore,
  forms: readonly FeedbackForm[],
): Promise<FeedbackFormResponse[]> {
  const pendingCounts = await store.getPendingCountsByFormIds(
    forms.map((form) => form.id),
    { signal: c.req.raw.signal },
  );
  return forms.map((form) =>
    formatFeedbackFormResponse(c, form, pendingCounts.get(form.id) ?? 0),
  );
}

/** Formats a single form with its current pending entry count. */
export async function formatFormWithPendingCount(
  c: Context<AppEnv>,
  store: D1FeedbackStore,
  form: FeedbackForm,
): Promise<FeedbackFormResponse> {
  const pendingCount = await store.getPendingCount(form.id, {
    signal: c.req.raw.signal,
  });
  return formatFeedbackFormResponse(c, form, pendingCount);
}

/** Creates a form under `projectId` and answers `201` with the formatted form. */
export async function createFormForProject(
  c: Context<AppEnv>,
  projectId: string,
  input: CreateFormBody,
) {
  const actor = resolveFeedbackActor(c);
  const store = createScopedFeedbackStore(c);
  const created = await store.createForm(
    {
      ...input,
      projectId,
    },
    {
      signal: c.req.raw.signal,
      ...actorOption(actor),
    },
  );
  return c.json(formatFeedbackFormResponse(c, created, 0), HTTP_CREATED);
}
