import { ELLIPSIS } from "./text";

const CONTEXT_TAG_SANITIZE_PATTERN = /<(\/?bitig-project-context)>/gi;

export function sanitizePlanningContextText(text: string): string {
  return text.replace(CONTEXT_TAG_SANITIZE_PATTERN, "&lt;$1&gt;");
}

export function compactSingleLine(text: string): string {
  return sanitizePlanningContextText(text).replace(/\s+/g, " ").trim();
}

export function clipPlanningText(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars <= ELLIPSIS.length) return ELLIPSIS.slice(0, maxChars);
  return `${text.slice(0, maxChars - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}

