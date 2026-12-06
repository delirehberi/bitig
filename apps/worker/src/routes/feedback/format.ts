import type { FeedbackEntry, FeedbackForm } from "@bitig/core";
import type { Context } from "hono";
import type { AppEnv } from "../../index";

export interface FeedbackFormResponse extends FeedbackForm {
  readonly publicPath: string;
  readonly publicUrl: string;
  readonly publicLink: string;
  readonly pendingCount: number;
}

export function buildFeedbackPublicPath(publicId: string): string {
  return `/f/${encodeURIComponent(publicId)}`;
}

export function buildFeedbackPublicUrl(c: Context<AppEnv>, publicId: string): string {
  const reqOrigin = new URL(c.req.url).origin;
  const publicPath = buildFeedbackPublicPath(publicId);
  return `${reqOrigin}${publicPath}`;
}

export function formatFeedbackFormResponse(
  c: Context<AppEnv>,
  form: FeedbackForm,
  pendingCount: number,
): FeedbackFormResponse {
  const publicPath = buildFeedbackPublicPath(form.publicId);
  const publicUrl = buildFeedbackPublicUrl(c, form.publicId);
  return {
    ...form,
    publicPath,
    publicUrl,
    publicLink: publicUrl,
    pendingCount,
  };
}

export interface TaskFeedbackFormSummary {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly publicId: string;
}

export interface TaskFeedbackEntryResponse extends FeedbackEntry {
  readonly formName?: string | undefined;
  readonly form: TaskFeedbackFormSummary | null;
  readonly submitter: {
    readonly name?: string | undefined;
    readonly email?: string | undefined;
  };
}

export function formatTaskFeedbackEntryResponse(
  entry: FeedbackEntry,
  form: FeedbackForm | null,
): TaskFeedbackEntryResponse {
  return {
    ...entry,
    ...(form ? { formName: form.name } : {}),
    form: form
      ? {
          id: form.id,
          name: form.name,
          title: form.title,
          publicId: form.publicId,
        }
      : null,
    submitter: {
      ...(entry.submitterName !== undefined ? { name: entry.submitterName } : {}),
      ...(entry.submitterEmail !== undefined ? { email: entry.submitterEmail } : {}),
    },
  };
}
