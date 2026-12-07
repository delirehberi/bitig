import { useEffect, type RefObject } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE));
}

function isOutsideOrContainer(current: Element | null, container: HTMLElement): boolean {
  return !(current instanceof Node) || !container.contains(current) || current === container;
}

function resolveWrappedTarget(
  container: HTMLElement,
  first: HTMLElement,
  last: HTMLElement,
  shiftKey: boolean,
): HTMLElement | null {
  const current = document.activeElement;
  // Focus on the container itself, or lost to <body> when its button was removed, counts as an edge too.
  const outside = isOutsideOrContainer(current, container);
  if (shiftKey) {
    return outside || current === first ? last : null;
  }
  return outside || current === last ? first : null;
}

function trapTabKey(e: KeyboardEvent, container: HTMLElement): void {
  if (e.key !== "Tab") return;
  const focusable = focusableIn(container);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) {
    e.preventDefault();
    container.focus();
    return;
  }
  const target = resolveWrappedTarget(container, first, last, e.shiftKey);
  if (target) {
    e.preventDefault();
    target.focus();
  }
}

/**
 * Keeps keyboard focus inside `containerRef` while `active`: focuses the container on open, wraps
 * Tab and Shift+Tab at its edges, and on close returns focus to whatever had it before opening.
 * The container needs `tabIndex={-1}` so it can take focus itself.
 */
export function useFocusTrap(containerRef: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!active || !container) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    container.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (container) trapTabKey(e, container);
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (opener?.isConnected) opener.focus();
    };
  }, [containerRef, active]);
}
