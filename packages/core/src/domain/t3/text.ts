export const ELLIPSIS = "\u2026";

export function truncateText(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}
