import type { CreateFeedbackFormInput, FeedbackEntry, FeedbackForm } from "@bitig/core";

export interface BasicAuthCredentials {
  readonly username: string;
  readonly password?: string;
}

export type AuthConfig =
  | string
  | BasicAuthCredentials
  | (() => string | null | undefined | Promise<string | null | undefined>);

export type OrgConfig = string | (() => string | null | undefined);

/** A feedback form as the management routes return it: the stored form plus its public link and pending count. */
export interface FeedbackFormSummary extends FeedbackForm {
  readonly publicPath: string;
  readonly publicUrl: string;
  readonly publicLink: string;
  readonly pendingCount: number;
}

/** The form a feedback entry came from, as the task feedback route embeds it. */
export interface TaskFeedbackFormSummary {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly publicId: string;
}

/** A feedback entry behind a feedback task, as `GET /api/tasks/:id/feedback` returns it. */
export interface TaskFeedbackDetail extends FeedbackEntry {
  readonly formName?: string | undefined;
  readonly form: TaskFeedbackFormSummary | null;
  readonly submitter: {
    readonly name?: string | undefined;
    readonly email?: string | undefined;
  };
}

/** What a reject or spam action returns: the feedback task it removed. */
export interface TaskFeedbackActionResult {
  readonly deletedTaskId: string;
}

/** What a merge returns: the feedback task it removed and the task the submission was merged into. */
export interface TaskFeedbackMergeResult extends TaskFeedbackActionResult {
  readonly mergedIntoTaskId: string;
}

/** Create body for `POST /api/projects/:id/feedback-forms`; the project comes from the path. */
export type CreateFeedbackFormBody = Omit<CreateFeedbackFormInput, "projectId" | "orgId">;

export interface ApiStorageOptions {
  readonly baseUrl?: string;
  readonly auth?: AuthConfig;
  readonly org?: OrgConfig;
  readonly fetch?: typeof fetch;
  /** Called whenever the API answers 401, e.g. so a dashboard can send the user to sign in. */
  readonly onUnauthorized?: () => void;
}
