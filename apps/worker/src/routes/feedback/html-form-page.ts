import {
  FEEDBACK_SUBMISSION_BODY_MAX,
  FEEDBACK_SUBMISSION_TITLE_MAX,
  type FeedbackForm,
} from "@bitig/core";
import { buildFeedbackPublicPath } from "./format";
import {
  renderCategoryField,
  renderEmailField,
  renderHiddenFields,
  renderNameField,
  renderTurnstileField,
  type FeedbackFormValues,
} from "./html-form-fields";
import { escapeHtml, renderFormDocument } from "./html-shared";

export interface RenderPublicFeedbackPageOptions {
  readonly embed?: boolean | undefined;
  readonly pageUrl?: string | undefined;
  readonly errorMessage?: string | undefined;
  readonly timestampMs?: number | undefined;
  readonly timestampSig?: string | undefined;
  readonly turnstileSiteKey?: string | undefined;
  readonly values?: FeedbackFormValues | undefined;
}

const PRIVACY_NOTE_FOOTER_HTML = `
      <p class="feedback-privacy-note">Your submission is reviewed by the project maintainers. Contact details are only visible to organisation members, your raw IP is never stored, and rejected or spam entries are purged after 30 days.</p>`;

function renderIntro(form: FeedbackForm): string {
  return form.intro.trim().length > 0
    ? `<p class="feedback-intro">${escapeHtml(form.intro)}</p>`
    : "";
}

function renderErrorAlert(errorMessage: string | undefined): string {
  return errorMessage !== undefined && errorMessage.length > 0
    ? `<div class="feedback-alert" role="alert">${escapeHtml(errorMessage)}</div>`
    : "";
}

interface FormFieldsHtml {
  readonly hidden: string;
  readonly category: string;
  readonly name: string;
  readonly email: string;
  readonly turnstile: string;
}

function renderFormFields(
  form: FeedbackForm,
  embed: boolean,
  options: RenderPublicFeedbackPageOptions | undefined,
): FormFieldsHtml {
  const values = options?.values;
  return {
    hidden: renderHiddenFields({
      embed,
      pageUrl: options?.pageUrl,
      timestampMs: options?.timestampMs,
      timestampSig: options?.timestampSig,
    }),
    category: renderCategoryField(form, values?.category ?? ""),
    name: renderNameField(form, values?.submitterName ?? ""),
    email: renderEmailField(form, values?.submitterEmail ?? ""),
    turnstile: renderTurnstileField(form, options?.turnstileSiteKey),
  };
}

function renderFormMain(
  form: FeedbackForm,
  embed: boolean,
  options: RenderPublicFeedbackPageOptions | undefined,
): string {
  const publicPath = buildFeedbackPublicPath(form.publicId);
  const actionUrl = embed ? `${publicPath}?embed=1` : publicPath;
  const titleVal = options?.values?.title ?? "";
  const bodyVal = options?.values?.body ?? "";
  const fields = renderFormFields(form, embed, options);
  return `<main class="feedback-card">
      <h1 class="feedback-title">${escapeHtml(form.title)}</h1>
      ${renderIntro(form)}
      ${renderErrorAlert(options?.errorMessage)}
      <form class="feedback-form" method="post" action="${escapeHtml(actionUrl)}">
        ${fields.hidden}
        <div class="feedback-field">
          <label class="feedback-label" for="feedback-title">Title <span aria-hidden="true">*</span></label>
          <input class="feedback-input" id="feedback-title" name="title" type="text" required maxlength="${String(FEEDBACK_SUBMISSION_TITLE_MAX)}" value="${escapeHtml(titleVal)}" />
        </div>
        ${fields.category}
        <div class="feedback-field">
          <label class="feedback-label" for="feedback-body">Details <span aria-hidden="true">*</span></label>
          <textarea class="feedback-textarea" id="feedback-body" name="body" required maxlength="${String(FEEDBACK_SUBMISSION_BODY_MAX)}" rows="5">${escapeHtml(bodyVal)}</textarea>
        </div>
        ${fields.name}
        ${fields.email}
        ${fields.turnstile}
        <div class="feedback-actions">
          <button class="feedback-submit" type="submit">Send feedback</button>
        </div>
      </form>
    </main>`;
}

export function renderPublicFeedbackPage(
  form: FeedbackForm,
  options?: RenderPublicFeedbackPageOptions,
): string {
  const embed = Boolean(options?.embed);
  return renderFormDocument(form, {
    embed,
    mainHtml: renderFormMain(form, embed, options),
    footerExtraHtml: PRIVACY_NOTE_FOOTER_HTML,
  });
}
