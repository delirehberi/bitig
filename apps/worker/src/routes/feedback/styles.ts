import { HALLMARK_COMPONENT_CSS } from "./styles-components";
import { HALLMARK_TOKENS_CSS } from "./styles-tokens";

function buildAccentOverride(accentColor: string): string {
  return `
      :root, [data-theme="dark"] {
        --form-accent: ${accentColor};
        --color-accent: ${accentColor};
        --color-accent-ink: ${accentColor};
        --color-focus: ${accentColor};
        --color-accent-soft: color-mix(in oklch, ${accentColor} 14%, var(--color-paper));
      }
      @media (prefers-color-scheme: dark) {
        :root:not([data-theme="light"]) {
          --form-accent: ${accentColor};
          --color-accent: ${accentColor};
          --color-accent-ink: ${accentColor};
          --color-focus: ${accentColor};
          --color-accent-soft: color-mix(in oklch, ${accentColor} 20%, var(--color-paper));
        }
      }`;
}

/** Inline `<style>` contents for the public feedback pages, with an optional accent override. */
export function buildHallmarkStyles(accentColor?: string): string {
  const accentOverride = accentColor ? buildAccentOverride(accentColor) : "";
  return `${HALLMARK_TOKENS_CSS}${accentOverride}${HALLMARK_COMPONENT_CSS}`;
}
