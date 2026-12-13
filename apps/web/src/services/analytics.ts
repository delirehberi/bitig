import { parseRoute, type Route } from "../routing/router";

/*
 * Google Analytics 4 through the unified Google tag (gtm.js). Both the managed
 * deployment and self-hosted ones report to the same container.
 *
 * Only sanitized paths and opaque user IDs are sent. Query strings are dropped
 * entirely (they carry invitation tokens and task or thread references), and
 * dynamic path segments are replaced with placeholders such as `:slug`.
 */

export const GOOGLE_TAG_ID = "GTM-N2ZFHFHC";

const GTM_SCRIPT_ID = "bitig-google-tag";
const GTM_SCRIPT_URL = `https://www.googletagmanager.com/gtm.js?id=${GOOGLE_TAG_ID}`;
const MANAGED_HOSTNAME = "bitig.emre.xyz";
const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const TEST_MODE = "test";

const PAGE_VIEW_EVENT = "page_view";
const JS_COMMAND = "js";
const SET_COMMAND = "set";
const EVENT_COMMAND = "event";
const USER_ID_PARAMETER = "user_id";
const USER_PROPERTIES_PARAMETER = "user_properties";

export type DeploymentType = "managed" | "self_hosted";
type AnalyticsAuthState = "anonymous" | "authenticated";
export type AnalyticsAccountState = "visitor" | "onboarding" | "active";
export type AnalyticsFlag = "true" | "false";

interface AnalyticsUserProperties {
  readonly deployment_type: DeploymentType;
  readonly auth_state: AnalyticsAuthState;
  readonly account_state: AnalyticsAccountState;
  readonly has_org: AnalyticsFlag;
  readonly has_project: AnalyticsFlag;
  readonly has_connected_host: AnalyticsFlag;
}

export type AnalyticsUserPropertyUpdate = Partial<AnalyticsUserProperties>;
export type AnalyticsEventParams = Readonly<Record<string, string | number | boolean>>;

/** The browser facts analytics depends on, passed in so tests can vary them. */
export interface AnalyticsEnvironment {
  readonly hostname: string;
  readonly mode: string;
  readonly href: string;
}

/** Each route maps to its path with placeholders for dynamic segments. Keys are exhaustive over `Route`. */
const ROUTE_PATHS: Record<Route["name"], string> = {
  landing: "/",
  docs: "/docs",
  overview: "/app",
  projects: "/projects",
  project: "/projects/:ref",
  tasks: "/tasks",
  task: "/tasks/:ref",
  webhooks: "/webhooks",
  conversations: "/conversations",
  project_conversations: "/projects/:key/conversations",
  queue: "/queue",
  settings: "/settings",
  reports: "/reports",
  profile: "/profile",
  settings_profile: "/settings/profile",
  settings_security: "/settings/security",
  org_settings: "/orgs/:slug/settings",
  org_members: "/orgs/:slug/members",
  admin_users: "/admin/users",
  login: "/login",
  register: "/register",
  not_found: "/not-found",
};

let analyticsActive = false;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...command: unknown[]) => void;
  }
}

function currentAnalyticsEnvironment(): AnalyticsEnvironment {
  return {
    hostname: window.location.hostname,
    mode: import.meta.env.MODE,
    href: window.location.href,
  };
}

export function deploymentTypeFor(hostname: string): DeploymentType {
  return hostname === MANAGED_HOSTNAME ? "managed" : "self_hosted";
}

export function toAnalyticsFlag(value: boolean): AnalyticsFlag {
  return value ? "true" : "false";
}

function isAnalyticsSuppressed(environment: AnalyticsEnvironment): boolean {
  return environment.mode === TEST_MODE || LOCAL_HOSTNAMES.has(environment.hostname);
}

/** The sanitized path for a route: no query string, dynamic segments replaced by placeholders. */
function sanitizeRoutePath(route: Route): string {
  const basePath = ROUTE_PATHS[route.name];
  if ("threadId" in route && route.threadId) return `${basePath}/:threadId`;
  return basePath;
}

/** Sanitized path for an absolute or relative URL. The query string and hash never reach the result. */
export function sanitizeAnalyticsPath(href: string): string {
  const url = new URL(href, window.location.origin);
  return sanitizeRoutePath(parseRoute(url.pathname, ""));
}

/**
 * Builds a non-array, array-like Arguments-tagged command object for `window.dataLayer`.
 * `gtm.js` skips `Array.isArray(entry)` and checks
 * `Object.prototype.toString.call(entry) === "[object Arguments]"` (copying own enumerable
 * numeric keys), so this matches the `gtag` contract while complying with `prefer-rest-params`.
 */
function createGtagCommand(args: readonly unknown[]): Record<number, unknown> {
  const command: Record<number, unknown> = {};
  for (let index = 0; index < args.length; index += 1) {
    command[index] = args[index];
  }
  Object.defineProperties(command, {
    length: { value: args.length, enumerable: false, writable: true, configurable: true },
    [Symbol.toStringTag]: { value: "Arguments", enumerable: false, configurable: true },
    [Symbol.iterator]: { value: Array.prototype[Symbol.iterator], enumerable: false, configurable: true },
  });
  return command;
}

/** Installs the `dataLayer` queue and the `gtag` function that GTM reads. */
function installGtagShim(): void {
  const dataLayer = window.dataLayer ?? [];
  window.dataLayer = dataLayer;
  window.gtag = (...args: unknown[]): void => {
    dataLayer.push(createGtagCommand(args));
  };
}

function injectGoogleTag(): void {
  const script = document.createElement("script");
  script.id = GTM_SCRIPT_ID;
  script.async = true;
  script.src = GTM_SCRIPT_URL;
  document.head.append(script);
}

/** Only sends commands once analytics is active, so suppressed or blocked environments never throw. */
function callGtag(...command: unknown[]): void {
  if (!analyticsActive || !window.gtag) return;
  try {
    window.gtag(...command);
  } catch {
    return;
  }
}

/**
 * Starts the Google tag once per page load. Suppressed environments (tests, localhost) install
 * nothing. Calling it again is a no-op because the script element already exists.
 */
export function initAnalytics(environment: AnalyticsEnvironment = currentAnalyticsEnvironment()): void {
  try {
    analyticsActive = !isAnalyticsSuppressed(environment);
    if (!analyticsActive || document.getElementById(GTM_SCRIPT_ID)) return;

    installGtagShim();
    callGtag(JS_COMMAND, new Date());
    setAnalyticsUserProperties({ deployment_type: deploymentTypeFor(environment.hostname) });
    // gtm.js sends its own initial page_view from the real URL, so override the location with the sanitized one first.
    const origin = new URL(environment.href).origin;
    const sanitizedPath = sanitizeAnalyticsPath(environment.href);
    callGtag(SET_COMMAND, { page_location: `${origin}${sanitizedPath}`, page_path: sanitizedPath });
    injectGoogleTag();
  } catch {
    analyticsActive = false;
  }
}

/**
 * Sends a sanitized page_view for an SPA navigation. `route` determines the path and `href`
 * supplies the origin; the query string is never sent.
 */
export function trackPageView(route: Route, href: string): void {
  try {
    const origin = new URL(href, window.location.origin).origin;
    const pagePath = sanitizeRoutePath(route);
    callGtag(EVENT_COMMAND, PAGE_VIEW_EVENT, { page_location: `${origin}${pagePath}`, page_path: pagePath });
  } catch {
    return;
  }
}

export function trackEvent(name: string, params: AnalyticsEventParams = {}): void {
  callGtag(EVENT_COMMAND, name, params);
}

/** `userId` must be an opaque ID such as `profile.id`. Pass `null` on logout to clear it. */
export function setAnalyticsUser(userId: string | null): void {
  callGtag(SET_COMMAND, USER_ID_PARAMETER, userId);
}

export function setAnalyticsUserProperties(properties: AnalyticsUserPropertyUpdate): void {
  callGtag(SET_COMMAND, USER_PROPERTIES_PARAMETER, properties);
}
