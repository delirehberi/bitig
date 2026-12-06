import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project, Task } from "@bitig/core";
import type { FeedbackFormResponse } from "../../src/routes/feedback";
import { TEST_AUTH_HEADER } from "../constants";
import { BASE_URL, createFeedbackTestContext, resetFeedbackTestHooks } from "./helpers/context";
import type { FeedbackTestContext } from "./helpers/context";

describe("REST API: Feedback form management (BIT-176)", () => {
  let app: FeedbackTestContext["app"];
  let req: FeedbackTestContext["req"];

  beforeEach(async () => {
    ({ app, req } = await createFeedbackTestContext());
  });

  afterEach(resetFeedbackTestHooks);

  it("renders GET /f/:publicId with Hallmark tokens, light/dark modes, accent colour, embed postMessage mode, and privacy note link", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Widget Project", key: "WDG" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Widget Feedback",
        title: "Share Feedback <Beta>",
        intro: "Tell us what you think & what we can improve.",
        fields: {
          email: "required",
          name: true,
          categories: ["Bug", "Feature Request"],
        },
        turnstile: true,
        accentColor: "#e11d48",
        thankYouText: "We appreciate your input!",
      },
    });
    expect(createRes.status).toBe(201);
    const form = await createRes.json<FeedbackFormResponse>();

    // Unauthenticated GET /f/:publicId (no auth headers, no CSRF header)
    const pageRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`),
      env,
    );
    expect(pageRes.status).toBe(200);
    expect(pageRes.headers.get("content-type")).toContain("text/html");
    const html = await pageRes.text();

    // Escapes title and intro, includes Hallmark tokens, light/dark mode, and accent colour
    expect(html).toContain("Share Feedback &lt;Beta&gt;");
    expect(html).not.toContain("Share Feedback <Beta>");
    expect(html).toContain("Tell us what you think &amp; what we can improve.");
    expect(html).toContain("--color-paper:");
    expect(html).toContain("--color-ink:");
    expect(html).toContain("--color-accent:");
    expect(html).toContain("--font-display:");
    expect(html).toContain("--font-body:");
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("color-scheme: light dark");
    expect(html).toContain("--form-accent: #e11d48");
    expect(html).toContain('data-accent-color="#e11d48"');

    // Includes configured fields, honeypot, signed timestamp, Turnstile, and page chrome
    expect(html).toContain('class="feedback-chrome-header"');
    expect(html).toContain('data-embed="false"');
    expect(html).toContain('name="title"');
    expect(html).toContain('name="body"');
    expect(html).toContain('name="category"');
    expect(html).toContain("Feature Request");
    expect(html).toContain('name="submitterName"');
    expect(html).toContain('name="submitterEmail"');
    expect(html).toContain('name="website"');
    expect(html).toContain('name="_ts"');
    expect(html).toContain('name="_sig"');
    expect(html).toContain("https://challenges.cloudflare.com/turnstile/v0/api.js");
    expect(html).not.toContain("bitig:feedback:resize");

    // Links to the privacy note and serves the privacy note page
    expect(html).toContain(`/f/${form.publicId}/privacy`);
    expect(html).toContain("Privacy note");
    const privacyRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}/privacy`),
      env,
    );
    expect(privacyRes.status).toBe(200);
    const privacyHtml = await privacyRes.text();
    expect(privacyHtml).toContain("raw IP address is never stored");
    expect(privacyHtml).toContain("30 days");

    // ?embed=1 drops outer page chrome and reports height via postMessage
    const embedRes = await app.fetch(
      new Request(
        `${BASE_URL}/f/${form.publicId}?embed=1&pageUrl=${encodeURIComponent("https://docs.example.com/guide")}`,
      ),
      env,
    );
    expect(embedRes.status).toBe(200);
    const embedHtml = await embedRes.text();
    expect(embedHtml).toContain('data-embed="true"');
    expect(embedHtml).toContain("is-embed");
    expect(embedHtml).not.toContain('class="feedback-chrome-header"');
    expect(embedHtml).toContain("window.parent.postMessage");
    expect(embedHtml).toContain("bitig:feedback:resize");
    expect(embedHtml).toContain('name="pageUrl" value="https://docs.example.com/guide"');
  });

  it("returns 404 for unknown or disabled feedback forms on GET and POST /f/:publicId", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Disabled Form Project", key: "DIS" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Disabled Form",
        enabled: false,
      },
    });
    expect(createRes.status).toBe(201);
    const disabledForm = await createRes.json<FeedbackFormResponse>();

    // Unknown publicId (valid format and invalid short format)
    const unknownGet = await app.fetch(
      new Request(`${BASE_URL}/f/unknown_public_id_123456`),
      env,
    );
    expect(unknownGet.status).toBe(404);

    const shortGet = await app.fetch(new Request(`${BASE_URL}/f/short`), env);
    expect(shortGet.status).toBe(404);

    const unknownPost = await app.fetch(
      new Request(`${BASE_URL}/f/unknown_public_id_123456`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Hi", body: "There" }),
      }),
      env,
    );
    expect(unknownPost.status).toBe(404);

    // Disabled form returns 404 on both GET and POST and creates no task
    const disabledGet = await app.fetch(
      new Request(`${BASE_URL}/f/${disabledForm.publicId}`),
      env,
    );
    expect(disabledGet.status).toBe(404);

    const disabledPostForm = await app.fetch(
      new Request(`${BASE_URL}/f/${disabledForm.publicId}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ title: "Attempt", body: "Should fail" }).toString(),
      }),
      env,
    );
    expect(disabledPostForm.status).toBe(404);

    const disabledPostJson = await app.fetch(
      new Request(`${BASE_URL}/f/${disabledForm.publicId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Attempt", body: "Should fail" }),
      }),
      env,
    );
    expect(disabledPostJson.status).toBe(404);

    const tasksRes = await req(`/api/tasks?projectId=${project.id}`, {
      authHeader: TEST_AUTH_HEADER,
    });
    expect(await tasksRes.json<Task[]>()).toEqual([]);
  });

  it("replaces X-Frame-Options: DENY and frame-ancestors 'none' with allowed_origins and challenges.cloudflare.com on /f/* only", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "CSP Project", key: "CSP" },
    });
    const project = await projectRes.json<Project>();

    // Form with allowed_origins configured
    const embeddableRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Embeddable Form",
        allowedOrigins: ["https://app.example.com/", "https://docs.example.com"],
      },
    });
    const embeddableForm = await embeddableRes.json<FeedbackFormResponse>();

    // Form with empty allowed_origins (link-only)
    const linkOnlyRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Link Only Form",
        allowedOrigins: [],
      },
    });
    const linkOnlyForm = await linkOnlyRes.json<FeedbackFormResponse>();

    // 1. /f/:publicId with allowed_origins
    const framedRes = await app.fetch(
      new Request(`${BASE_URL}/f/${embeddableForm.publicId}`),
      env,
    );
    expect(framedRes.status).toBe(200);
    expect(framedRes.headers.get("x-frame-options")).toBeNull();
    const framedCsp = framedRes.headers.get("content-security-policy") ?? "";
    expect(framedCsp).toContain(
      "frame-ancestors https://app.example.com https://docs.example.com",
    );
    expect(framedCsp).not.toContain("frame-ancestors 'none'");
    expect(framedCsp).toContain("challenges.cloudflare.com");

    // 2. /f/:publicId with empty allowed_origins keeps frame-ancestors 'none' and removes X-Frame-Options
    const unframedRes = await app.fetch(
      new Request(`${BASE_URL}/f/${linkOnlyForm.publicId}`),
      env,
    );
    expect(unframedRes.status).toBe(200);
    expect(unframedRes.headers.get("x-frame-options")).toBeNull();
    const unframedCsp = unframedRes.headers.get("content-security-policy") ?? "";
    expect(unframedCsp).toContain("frame-ancestors 'none'");
    expect(unframedCsp).toContain("challenges.cloudflare.com");

    // 3. Non-/f/* routes keep global X-Frame-Options: DENY and frame-ancestors 'none'
    const healthRes = await app.fetch(new Request(`${BASE_URL}/health`), env);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("x-frame-options")).toBe("DENY");
    const healthCsp = healthRes.headers.get("content-security-policy") ?? "";
    expect(healthCsp).toContain("frame-ancestors 'none'");
    expect(healthCsp).not.toContain("challenges.cloudflare.com");
  });
});
