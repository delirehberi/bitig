import type { FeedbackForm } from "@bitig/core";
import { buildFeedbackPublicPath } from "./format";
import { buildHallmarkStyles } from "./styles";

// ---------------------------------------------------------------------------
// Server-Rendered HTML building blocks (Hallmark tokens, light & dark, accent colour, embed)
// ---------------------------------------------------------------------------

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** `<!doctype html>` through `</head>` with the escaped title and inline Hallmark styles. */
export function renderDocumentHead(title: string, accentColor?: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>${buildHallmarkStyles(accentColor)}</style>
</head>`;
}

function buildEmbedResizeScript(publicId: string): string {
  const safePublicId = JSON.stringify(publicId);
  return `<script>
(function () {
  if (!window.parent || window.parent === window) return;
  function reportHeight() {
    var docEl = document.documentElement;
    var body = document.body;
    var height = Math.ceil(
      Math.max(
        body ? body.scrollHeight : 0,
        docEl ? docEl.scrollHeight : 0,
        body ? body.offsetHeight : 0
      )
    );
    window.parent.postMessage(
      { type: "bitig:feedback:resize", publicId: ${safePublicId}, height: height },
      "*"
    );
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", reportHeight);
  } else {
    reportHeight();
  }
  window.addEventListener("load", reportHeight);
  window.addEventListener("resize", reportHeight);
  if (typeof ResizeObserver === "function" && document.body) {
    new ResizeObserver(reportHeight).observe(document.body);
  }
})();
</script>`;
}

function renderChromeHeader(form: FeedbackForm, embed: boolean): string {
  if (embed) {
    return "";
  }
  return `<header class="feedback-chrome-header">
        <span>${escapeHtml(form.name)}</span>
        <span>Feedback</span>
      </header>`;
}

function renderBodyOpenTag(form: FeedbackForm, embed: boolean): string {
  const accentAttr =
    form.accentColor !== undefined ? ` data-accent-color="${escapeHtml(form.accentColor)}"` : "";
  return `<body class="feedback-body${embed ? " is-embed" : ""}" data-embed="${embed ? "true" : "false"}"${accentAttr}>`;
}

export interface FormDocumentParts {
  readonly embed: boolean;
  /** The `<main>…</main>` element. */
  readonly mainHtml: string;
  /** Markup appended after the privacy link inside the footer. */
  readonly footerExtraHtml: string;
}

/** Full document shell shared by the form page and the thank-you page. */
export function renderFormDocument(form: FeedbackForm, parts: FormDocumentParts): string {
  const { embed } = parts;
  const privacyHref = `${buildFeedbackPublicPath(form.publicId)}/privacy`;
  const linkTarget = embed ? ' target="_blank" rel="noopener noreferrer"' : "";
  return `${renderDocumentHead(form.title, form.accentColor)}
${renderBodyOpenTag(form, embed)}
  <div class="feedback-shell">
    ${renderChromeHeader(form, embed)}
    ${parts.mainHtml}
    <footer class="feedback-footer" id="privacy">
      <a class="feedback-privacy-link" href="${escapeHtml(privacyHref)}"${linkTarget}>Privacy note</a>${parts.footerExtraHtml}
    </footer>
  </div>
  ${embed ? buildEmbedResizeScript(form.publicId) : ""}
</body>
</html>`;
}
