import {
  FEEDBACK_SUBMITTER_EMAIL_MAX,
  FEEDBACK_SUBMITTER_NAME_MAX,
  type FeedbackForm,
} from "@bitig/core";
import { escapeHtml } from "./html-shared";

// ---------------------------------------------------------------------------
// Optional / hidden fields of the public feedback form
// ---------------------------------------------------------------------------

export interface FeedbackFormValues {
  readonly title?: string | undefined;
  readonly body?: string | undefined;
  readonly category?: string | undefined;
  readonly submitterName?: string | undefined;
  readonly submitterEmail?: string | undefined;
}

export const HONEYPOT_FIELD_HTML = `<div class="feedback-hp" aria-hidden="true">
          <label for="feedback-website">Website</label>
          <input id="feedback-website" name="website" type="text" tabindex="-1" autocomplete="off" value="" />
        </div>`;

export function renderCategoryField(form: FeedbackForm, categoryVal: string): string {
  if (form.fields.categories.length === 0) {
    return "";
  }
  const optionsHtml = form.fields.categories
    .map(
      (cat) =>
        `<option value="${escapeHtml(cat)}"${cat === categoryVal ? " selected" : ""}>${escapeHtml(cat)}</option>`,
    )
    .join("\n            ");
  return `<div class="feedback-field">
          <label class="feedback-label" for="feedback-category">Category <span class="feedback-optional">(optional)</span></label>
          <select class="feedback-select" id="feedback-category" name="category">
            <option value="">Select a category</option>
            ${optionsHtml}
          </select>
        </div>`;
}

export function renderNameField(form: FeedbackForm, nameVal: string): string {
  if (!form.fields.name) {
    return "";
  }
  return `<div class="feedback-field">
        <label class="feedback-label" for="feedback-name">Name <span class="feedback-optional">(optional)</span></label>
        <input class="feedback-input" id="feedback-name" name="submitterName" type="text" maxlength="${String(FEEDBACK_SUBMITTER_NAME_MAX)}" value="${escapeHtml(nameVal)}" autocomplete="name" />
      </div>`;
}

export function renderEmailField(form: FeedbackForm, emailVal: string): string {
  const emailMode = form.fields.email;
  if (emailMode === "off") {
    return "";
  }
  const required = emailMode === "required";
  const marker = required
    ? '<span aria-hidden="true">*</span>'
    : '<span class="feedback-optional">(optional)</span>';
  return `<div class="feedback-field">
          <label class="feedback-label" for="feedback-email">Email ${marker}</label>
          <input class="feedback-input" id="feedback-email" name="submitterEmail" type="email" maxlength="${String(FEEDBACK_SUBMITTER_EMAIL_MAX)}" value="${escapeHtml(emailVal)}" autocomplete="email"${required ? " required" : ""} />
        </div>`;
}

export function renderTurnstileField(form: FeedbackForm, turnstileSiteKey?: string): string {
  if (!form.turnstile) {
    return "";
  }
  const siteKey = turnstileSiteKey?.trim() ?? "";
  const siteKeyAttr = siteKey.length > 0 ? ` data-sitekey="${escapeHtml(siteKey)}"` : "";
  return `<div class="feedback-field feedback-turnstile">
        <div class="cf-turnstile"${siteKeyAttr} data-action="feedback"></div>
      </div>
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`;
}

export interface HiddenFieldOptions {
  readonly embed: boolean;
  readonly pageUrl?: string | undefined;
  readonly timestampMs?: number | undefined;
  readonly timestampSig?: string | undefined;
}

function renderTimestampFields(options: HiddenFieldOptions): string {
  if (options.timestampMs === undefined || options.timestampSig === undefined) {
    return "";
  }
  return `<input type="hidden" name="_ts" value="${String(Math.trunc(options.timestampMs))}" />
        <input type="hidden" name="_sig" value="${escapeHtml(options.timestampSig)}" />`;
}

/** Hidden embed / page URL / signed timestamp inputs followed by the honeypot field. */
export function renderHiddenFields(options: HiddenFieldOptions): string {
  const hiddenEmbedHtml = options.embed ? `<input type="hidden" name="embed" value="1" />` : "";
  const hiddenPageUrlHtml =
    options.pageUrl !== undefined && options.pageUrl.length > 0
      ? `<input type="hidden" name="pageUrl" value="${escapeHtml(options.pageUrl)}" />`
      : "";
  return `${hiddenEmbedHtml}
        ${hiddenPageUrlHtml}
        ${renderTimestampFields(options)}
        ${HONEYPOT_FIELD_HTML}`;
}
