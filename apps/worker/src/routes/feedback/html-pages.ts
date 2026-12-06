import type { FeedbackForm } from "@bitig/core";
import { buildFeedbackPublicPath } from "./format";
import { escapeHtml, renderDocumentHead, renderFormDocument } from "./html-shared";

const PRIVACY_LIST_HTML = `<ul>
        <li>Submissions create a pending item for project maintainers to review.</li>
        <li>Optional name and email fields are shown only to organisation members and are never included in public task descriptions.</li>
        <li>Your raw IP address is never stored; only a keyed HMAC hash and truncated user-agent are kept to prevent spam and duplicate posts.</li>
        <li>Rejected and spam submissions are deleted immediately and their metadata rows are automatically purged after 30 days.</li>
      </ul>`;

export function renderFeedbackThankYouPage(
  form: FeedbackForm,
  options?: { readonly embed?: boolean | undefined },
): string {
  return renderFormDocument(form, {
    embed: Boolean(options?.embed),
    mainHtml: `<main class="feedback-card" role="status" aria-live="polite">
      <h1 class="feedback-title">${escapeHtml(form.title)}</h1>
      <p class="feedback-thank-you">${escapeHtml(form.thankYouText)}</p>
    </main>`,
    footerExtraHtml: "",
  });
}

export function renderFeedbackPrivacyPage(form?: FeedbackForm): string {
  const title = form ? `Privacy note \u2014 ${form.title}` : "Feedback privacy note";
  const backHref = form ? buildFeedbackPublicPath(form.publicId) : undefined;
  const backLinkHtml = backHref
    ? `<p><a class="feedback-privacy-link" href="${escapeHtml(backHref)}">Back to form</a></p>`
    : "";
  return `${renderDocumentHead(title, form?.accentColor)}
<body class="feedback-body">
  <div class="feedback-shell">
    <main class="feedback-card">
      <h1 class="feedback-title">${escapeHtml(title)}</h1>
      <p class="feedback-intro">How feedback submissions are handled and retained:</p>
      ${PRIVACY_LIST_HTML}
      ${backLinkHtml}
    </main>
  </div>
</body>
</html>`;
}

export function renderFeedbackNotFoundPage(): string {
  return `${renderDocumentHead("Form not found")}
<body class="feedback-body">
  <div class="feedback-shell">
    <main class="feedback-card">
      <h1 class="feedback-title">Form not found</h1>
      <p class="feedback-intro">This feedback form does not exist or is no longer accepting submissions.</p>
    </main>
  </div>
</body>
</html>`;
}
