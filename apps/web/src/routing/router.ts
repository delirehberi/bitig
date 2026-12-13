import { useSyncExternalStore } from "react";
import { hrefFor } from "./route-href";
import {
  TASK_PARAM,
  parseRoute,
  supportsTaskModal,
  trimTrailingSlash,
  withQuery,
  type ConversationsRoute,
  type ProjectDetailTab,
  type Route,
} from "./route-codec";

export { hrefFor, parseRoute, type ConversationsRoute, type ProjectDetailTab, type Route };

/*
 * A small History API router. The Worker serves index.html for every
 * path that is not /api, /health or /mcp (`not_found_handling` in
 * apps/worker/wrangler.jsonc), so deep links and refreshes land here.
 */

const NAVIGATE_EVENT = "bitig:navigate";

/** Builds an href to a task's dedicated full-page detail route (`/tasks/BIT-123`). */
export function taskPageHref(ref: string): string {
  return hrefFor({ name: "task", ref });
}

/** Builds an href to a project's dedicated full-page detail route (`/projects/BIT`). */
export function projectPageHref(ref: string, tab?: ProjectDetailTab): string {
  return hrefFor({
    name: "project",
    ref,
    ...(tab && tab !== "details" ? { tab } : {}),
  });
}

/**
 * Builds an href that opens (or closes when `taskRef` is `undefined`) the task detail modal on
 * the current workspace page while keeping the current route and query filters intact.
 */
export function taskHref(
  taskRef: string | undefined,
  locationHref = `${window.location.pathname}${window.location.search}`,
): string {
  const url = new URL(locationHref, "http://bitig.local");
  const route = parseRoute(url.pathname, url.search);
  if (supportsTaskModal(route.name)) {
    const params = new URLSearchParams(url.search);
    if (taskRef) params.set(TASK_PARAM, taskRef);
    else params.delete(TASK_PARAM);
    return withQuery(trimTrailingSlash(url.pathname), params);
  }
  return hrefFor(taskRef ? { name: "tasks", taskRef } : { name: "tasks" });
}

export function navigate(href: string, options: { readonly replace?: boolean } = {}): void {
  const current = `${window.location.pathname}${window.location.search}`;
  if (href === current) return;
  if (options.replace) {
    window.history.replaceState(null, "", href);
  } else {
    window.history.pushState(null, "", href);
  }
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener(NAVIGATE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(NAVIGATE_EVENT, onChange);
  };
}

function currentHref(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/** The current path plus query string; re-renders on navigate() and back/forward. */
export function useLocationHref(): string {
  return useSyncExternalStore(subscribe, currentHref);
}

export function useRoute(): Route {
  const href = useLocationHref();
  const url = new URL(href, window.location.origin);
  return parseRoute(url.pathname, url.search);
}
