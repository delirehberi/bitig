import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseRoute } from "../routing/router";
import {
  GOOGLE_TAG_ID,
  initAnalytics,
  sanitizeAnalyticsPath,
  setAnalyticsUser,
  setAnalyticsUserProperties,
  trackEvent,
  trackPageView,
  type AnalyticsEnvironment,
} from "./analytics";

const SCRIPT_ID = "bitig-google-tag";
const MANAGED_ENV: AnalyticsEnvironment = {
  hostname: "bitig.emre.xyz",
  mode: "production",
  href: "https://bitig.emre.xyz/app",
};

/** The commands GTM would read, in order. dataLayer entries are `arguments` objects. */
function recordedCommands(): unknown[][] {
  return (window.dataLayer ?? []).map((entry) => Array.from(entry as ArrayLike<unknown>));
}

function lastCommand(): unknown[] | undefined {
  return recordedCommands().at(-1);
}

beforeEach(() => {
  delete window.dataLayer;
  delete window.gtag;
  document.getElementById(SCRIPT_ID)?.remove();
});

afterEach(() => {
  document.getElementById(SCRIPT_ID)?.remove();
});

describe("initAnalytics", () => {
  it("queues js and deployment_type, then injects the unified tag without a config command", () => {
    initAnalytics(MANAGED_ENV);

    const script = document.getElementById(SCRIPT_ID);
    expect(script).toBeInstanceOf(HTMLScriptElement);
    expect(script).toMatchObject({ async: true });
    expect((script as HTMLScriptElement).src).toBe(`https://www.googletagmanager.com/gtm.js?id=${GOOGLE_TAG_ID}`);

    const commands = recordedCommands();
    expect(commands[0]?.[0]).toBe("js");
    expect(commands[0]?.[1]).toBeInstanceOf(Date);
    expect(commands).toContainEqual(["set", "user_properties", { deployment_type: "managed" }]);
    expect(commands.some((command) => command[0] === "config")).toBe(false);
  });

  it("reports self-hosted deployments as self_hosted", () => {
    initAnalytics({ ...MANAGED_ENV, hostname: "bitig.example.org" });

    expect(recordedCommands()).toContainEqual(["set", "user_properties", { deployment_type: "self_hosted" }]);
  });

  it("does not inject the tag twice", () => {
    initAnalytics(MANAGED_ENV);
    initAnalytics(MANAGED_ENV);

    expect(document.querySelectorAll(`#${SCRIPT_ID}`)).toHaveLength(1);
  });

  it.each([
    ["localhost", { hostname: "localhost", mode: "production" }],
    ["127.0.0.1", { hostname: "127.0.0.1", mode: "production" }],
    ["IPv6 loopback", { hostname: "[::1]", mode: "production" }],
    ["test mode", { hostname: "bitig.emre.xyz", mode: "test" }],
  ])("loads nothing and emits nothing on %s", (_label, overrides) => {
    initAnalytics({ ...MANAGED_ENV, ...overrides });
    trackEvent("activation_step");
    trackPageView(parseRoute("/app", ""), "https://bitig.emre.xyz/app");

    expect(document.getElementById(SCRIPT_ID)).toBeNull();
    expect(window.dataLayer).toBeUndefined();
  });

  it("replaces a sensitive invitation URL in the initial page location", () => {
    initAnalytics({
      ...MANAGED_ENV,
      href: "https://bitig.emre.xyz/register?invite=secret-token&next=%2Fapp",
    });

    expect(recordedCommands()).toContainEqual([
      "set",
      { page_location: "https://bitig.emre.xyz/register", page_path: "/register" },
    ]);
    expect(JSON.stringify(recordedCommands())).not.toContain("secret-token");
  });
});

describe("sanitizeAnalyticsPath", () => {
  it.each([
    ["/login?invite=inv-1&next=%2Fapp", "/login"],
    ["/register?invite=inv-1", "/register"],
    ["/tasks/BIT-64?task=BIT-1", "/tasks/:ref"],
    ["/projects/BIT?tab=memory", "/projects/:ref"],
    ["/orgs/acme/settings?task=BIT-41", "/orgs/:slug/settings"],
    ["/orgs/acme/members", "/orgs/:slug/members"],
    ["/conversations/thread-1", "/conversations/:threadId"],
    ["/projects/BIT/conversations/thread-1", "/projects/:key/conversations/:threadId"],
    ["/projects/BIT/conversations", "/projects/:key/conversations"],
    ["/app?task=BIT-64#panel", "/app"],
  ])("turns %s into %s", (href, expected) => {
    expect(sanitizeAnalyticsPath(href)).toBe(expected);
  });

  it("never leaks org slugs, task codes, or thread IDs", () => {
    const sanitized = [
      sanitizeAnalyticsPath("/orgs/private-org/settings"),
      sanitizeAnalyticsPath("/tasks/BIT-359"),
      sanitizeAnalyticsPath("/projects/SECRET"),
      sanitizeAnalyticsPath("/projects/SECRET/conversations/t-99"),
    ].join(" ");

    expect(sanitized).not.toMatch(/private-org|BIT-359|SECRET|t-99/);
  });
});

describe("trackPageView", () => {
  it("sends a page_view with the sanitized path and no query string", () => {
    initAnalytics(MANAGED_ENV);
    trackPageView(
      parseRoute("/orgs/acme/settings", "?task=BIT-41"),
      "https://bitig.emre.xyz/orgs/acme/settings?task=BIT-41",
    );

    expect(lastCommand()).toEqual([
      "event",
      "page_view",
      { page_location: "https://bitig.emre.xyz/orgs/:slug/settings", page_path: "/orgs/:slug/settings" },
    ]);
  });
});

describe("user identity", () => {
  it("sets the opaque user ID and clears it with null on logout", () => {
    initAnalytics(MANAGED_ENV);

    setAnalyticsUser("0190c1a2-7d3e-7000-8000-000000000001");
    expect(lastCommand()).toEqual(["set", "user_id", "0190c1a2-7d3e-7000-8000-000000000001"]);

    setAnalyticsUser(null);
    expect(lastCommand()).toEqual(["set", "user_id", null]);
  });

  it("sends user property updates", () => {
    initAnalytics(MANAGED_ENV);

    setAnalyticsUserProperties({ auth_state: "authenticated", account_state: "active", has_org: "true" });

    expect(lastCommand()).toEqual([
      "set",
      "user_properties",
      { auth_state: "authenticated", account_state: "active", has_org: "true" },
    ]);
  });
});

describe("gtag command contract", () => {
  it("pushes non-array Arguments-tagged entries with only numeric enumerable keys for gtm.js", () => {
    initAnalytics(MANAGED_ENV);
    trackEvent("activation_step", { step: "project_created" });

    const entry = window.dataLayer?.at(-1);
    expect(entry).toBeDefined();
    expect(Array.isArray(entry)).toBe(false);
    expect(Object.prototype.toString.call(entry)).toBe("[object Arguments]");
    expect(Object.keys(entry as Record<string, unknown>)).toEqual(["0", "1", "2"]);
    expect(Array.from(entry as ArrayLike<unknown>)).toEqual(["event", "activation_step", { step: "project_created" }]);
  });
});

describe("fail-safe helpers", () => {
  it("do nothing and never throw when analytics is suppressed", () => {
    initAnalytics({ ...MANAGED_ENV, hostname: "localhost" });

    expect(() => {
      trackEvent("activation_step", { step: "project_created" });
      setAnalyticsUser("user-1");
      setAnalyticsUserProperties({ has_project: "true" });
    }).not.toThrow();
    expect(window.dataLayer).toBeUndefined();
  });

  it("swallow errors if window.gtag throws (e.g. ad-blocker stub)", () => {
    initAnalytics(MANAGED_ENV);
    window.gtag = () => {
      throw new Error("blocked by extension");
    };

    expect(() => {
      trackEvent("activation_step", { step: "project_created" });
      trackPageView(parseRoute("/app", ""), "https://bitig.emre.xyz/app");
      setAnalyticsUser("user-1");
      setAnalyticsUserProperties({ has_project: "true" });
    }).not.toThrow();
  });
});
