import { vi } from "vitest";
import { REDUCED_MOTION_QUERY } from "./usePrefersReducedMotion";

const ORIGINAL_MATCH_MEDIA_DESCRIPTOR = Object.getOwnPropertyDescriptor(window, "matchMedia");

export function restoreMatchMedia(): void {
  if (ORIGINAL_MATCH_MEDIA_DESCRIPTOR) {
    Object.defineProperty(window, "matchMedia", ORIGINAL_MATCH_MEDIA_DESCRIPTOR);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
}

function createMediaQueryList(
  query: string,
  getMatches: () => boolean,
  listeners: Set<(event: MediaQueryListEvent) => void>,
): MediaQueryList {
  return {
    get matches() {
      return getMatches();
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      if (typeof listener === "function") {
        listeners.add(listener);
      }
    },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      if (typeof listener === "function") {
        listeners.delete(listener);
      }
    },
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };
}

export function mockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const reducedMql = createMediaQueryList(REDUCED_MOTION_QUERY, () => matches, listeners);

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => {
      if (query === REDUCED_MOTION_QUERY) return reducedMql;
      return createMediaQueryList(query, () => false, new Set());
    }),
  });

  return {
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: REDUCED_MOTION_QUERY } as MediaQueryListEvent;
      for (const listener of listeners) listener(event);
    },
    restore: restoreMatchMedia,
  };
}
