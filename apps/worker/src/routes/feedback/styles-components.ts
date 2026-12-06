// Component styles for the public feedback pages (shell, card, fields, footer, embed mode).
// Kept verbatim: the rendered <style> output must stay byte-identical.
export const HALLMARK_COMPONENT_CSS = `

    *, *::before, *::after {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      font-family: var(--font-body);
      font-size: var(--text-base);
      line-height: 1.55;
      color: var(--color-ink);
      background-color: var(--color-paper);
      -webkit-font-smoothing: antialiased;
    }

    .feedback-shell {
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: var(--space-xl) var(--space-md);
    }

    body.is-embed .feedback-shell {
      min-height: auto;
      padding: var(--space-md);
    }

    .feedback-chrome-header {
      max-width: 36rem;
      width: 100%;
      margin: 0 auto var(--space-md);
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: var(--font-display);
      font-size: var(--text-xs);
      font-weight: 600;
      letter-spacing: 0.02em;
      color: var(--color-ink-3);
    }

    .feedback-card {
      max-width: 36rem;
      width: 100%;
      margin: 0 auto;
      background-color: var(--color-paper-2);
      border: var(--rule-hairline) solid var(--color-rule);
      border-radius: var(--radius-lg);
      padding: var(--space-xl);
      border-top: 4px solid var(--color-accent);
    }

    body.is-embed .feedback-card {
      max-width: none;
      background-color: var(--color-paper);
      border: none;
      border-radius: 0;
      padding: 0;
    }

    .feedback-title {
      margin: 0 0 var(--space-xs);
      font-family: var(--font-display);
      font-size: var(--text-xl);
      font-weight: 700;
      line-height: 1.25;
      color: var(--color-ink);
    }

    .feedback-intro {
      margin: 0 0 var(--space-lg);
      font-size: var(--text-sm);
      color: var(--color-ink-2);
      white-space: pre-line;
    }

    .feedback-alert {
      margin: 0 0 var(--space-md);
      padding: var(--space-sm) var(--space-md);
      border-radius: var(--radius-sm);
      border: var(--rule-hairline) solid var(--color-danger);
      background-color: var(--color-danger-soft);
      color: var(--color-danger);
      font-size: var(--text-sm);
    }

    .feedback-thank-you {
      padding: var(--space-md) 0;
      font-size: var(--text-base);
      color: var(--color-ink);
      white-space: pre-line;
    }

    .feedback-field {
      margin-bottom: var(--space-md);
    }

    .feedback-hp {
      position: absolute !important;
      left: -10000px !important;
      top: auto !important;
      width: 1px !important;
      height: 1px !important;
      overflow: hidden !important;
    }

    .feedback-label {
      display: block;
      margin-bottom: var(--space-2xs);
      font-family: var(--font-display);
      font-size: var(--text-sm);
      font-weight: 600;
      color: var(--color-ink);
    }

    .feedback-optional {
      font-weight: 400;
      color: var(--color-ink-3);
      font-size: var(--text-xs);
    }

    .feedback-input,
    .feedback-select,
    .feedback-textarea {
      width: 100%;
      font-family: var(--font-body);
      font-size: var(--text-base);
      color: var(--color-ink);
      background-color: var(--color-paper);
      border: var(--rule-hairline) solid var(--color-rule-strong);
      border-radius: var(--radius-sm);
      padding: var(--space-xs) var(--space-sm);
      transition: border-color var(--dur-short) var(--ease-out);
    }

    body.is-embed .feedback-input,
    body.is-embed .feedback-select,
    body.is-embed .feedback-textarea {
      background-color: var(--color-paper-2);
    }

    .feedback-textarea {
      resize: vertical;
      min-height: 7.5rem;
    }

    .feedback-input:focus,
    .feedback-select:focus,
    .feedback-textarea:focus {
      outline: 2px solid var(--color-focus);
      outline-offset: 1px;
      border-color: var(--color-accent);
    }

    .feedback-actions {
      margin-top: var(--space-lg);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-md);
      flex-wrap: wrap;
    }

    .feedback-submit {
      appearance: none;
      border: none;
      border-radius: var(--radius-pill);
      background-color: var(--color-accent);
      color: var(--color-paper);
      font-family: var(--font-display);
      font-size: var(--text-sm);
      font-weight: 600;
      padding: var(--space-sm) var(--space-lg);
      cursor: pointer;
      transition: opacity var(--dur-short) var(--ease-out);
    }

    .feedback-submit:hover {
      opacity: 0.92;
    }

    .feedback-submit:focus-visible {
      outline: 2px solid var(--color-focus);
      outline-offset: 2px;
    }

    .feedback-footer {
      max-width: 36rem;
      width: 100%;
      margin: var(--space-md) auto 0;
      font-size: var(--text-xs);
      color: var(--color-ink-3);
    }

    body.is-embed .feedback-footer {
      max-width: none;
      margin-top: var(--space-sm);
    }

    .feedback-privacy-link {
      color: var(--color-ink-2);
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    .feedback-privacy-note {
      margin: var(--space-2xs) 0 0;
      color: var(--color-ink-3);
      line-height: 1.45;
    }
  `;
