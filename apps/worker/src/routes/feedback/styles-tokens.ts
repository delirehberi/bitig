// Hallmark design tokens (light, dark, and forced-dark) for the public feedback pages.
// Kept verbatim: the rendered <style> output must stay byte-identical.
export const HALLMARK_TOKENS_CSS = `
    :root {
      color-scheme: light dark;
      --color-paper: oklch(97.6% 0.011 80);
      --color-paper-2: oklch(95.4% 0.015 78);
      --color-paper-3: oklch(92.6% 0.02 76);
      --color-ink: oklch(27% 0.024 52);
      --color-ink-2: oklch(43% 0.024 55);
      --color-ink-3: oklch(51% 0.02 60);
      --color-rule: oklch(88.5% 0.02 74);
      --color-rule-strong: oklch(80% 0.026 70);
      --color-accent: oklch(62% 0.12 45);
      --color-accent-ink: oklch(44% 0.11 45);
      --color-accent-soft: oklch(93% 0.035 55);
      --color-ok: oklch(52% 0.1 155);
      --color-ok-soft: oklch(94% 0.035 155);
      --color-danger: oklch(51% 0.15 25);
      --color-danger-soft: oklch(94% 0.03 25);
      --color-focus: oklch(48% 0.13 45);
      --font-display: "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif;
      --font-body: "Atkinson Hyperlegible Next Variable", "Atkinson Hyperlegible Next", system-ui, sans-serif;
      --font-mono: "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace;
      --text-2xs: 0.6875rem;
      --text-xs: 0.75rem;
      --text-sm: 0.875rem;
      --text-base: 1rem;
      --text-lg: 1.125rem;
      --text-xl: 1.375rem;
      --text-2xl: 1.75rem;
      --space-2xs: 4px;
      --space-xs: 8px;
      --space-sm: 12px;
      --space-md: 16px;
      --space-lg: 24px;
      --space-xl: 32px;
      --space-2xl: 48px;
      --radius-sm: 8px;
      --radius-md: 14px;
      --radius-lg: 22px;
      --radius-pill: 999px;
      --rule-hairline: 1px;
      --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
      --dur-short: 120ms;
      --dur-med: 220ms;
      --measure: 62ch;
    }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        --color-paper: oklch(18% 0.014 55);
        --color-paper-2: oklch(22% 0.016 55);
        --color-paper-3: oklch(26% 0.018 55);
        --color-ink: oklch(93% 0.012 78);
        --color-ink-2: oklch(76% 0.016 74);
        --color-ink-3: oklch(62% 0.016 70);
        --color-rule: oklch(30% 0.018 55);
        --color-rule-strong: oklch(38% 0.022 55);
        --color-accent: oklch(68% 0.12 45);
        --color-accent-ink: oklch(80% 0.1 45);
        --color-accent-soft: oklch(27% 0.04 45);
        --color-ok: oklch(68% 0.11 155);
        --color-ok-soft: oklch(25% 0.04 155);
        --color-danger: oklch(68% 0.15 25);
        --color-danger-soft: oklch(26% 0.05 25);
        --color-focus: oklch(72% 0.13 45);
      }
    }

    [data-theme="dark"] {
      --color-paper: oklch(18% 0.014 55);
      --color-paper-2: oklch(22% 0.016 55);
      --color-paper-3: oklch(26% 0.018 55);
      --color-ink: oklch(93% 0.012 78);
      --color-ink-2: oklch(76% 0.016 74);
      --color-ink-3: oklch(62% 0.016 70);
      --color-rule: oklch(30% 0.018 55);
      --color-rule-strong: oklch(38% 0.022 55);
      --color-accent: oklch(68% 0.12 45);
      --color-accent-ink: oklch(80% 0.1 45);
      --color-accent-soft: oklch(27% 0.04 45);
      --color-ok: oklch(68% 0.11 155);
      --color-ok-soft: oklch(25% 0.04 155);
      --color-danger: oklch(68% 0.15 25);
      --color-danger-soft: oklch(26% 0.05 25);
      --color-focus: oklch(72% 0.13 45);
    }
    `;
