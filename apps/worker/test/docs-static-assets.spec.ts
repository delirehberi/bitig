import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// Static files are served by the ASSETS binding (the platform layer ahead of the Worker, which
// the Vitest entry point bypasses), so requests go straight to it with the same asset rules.
const BASE_URL = "https://bitig.test";
const SITE_ORIGIN = "https://bitig.emre.xyz";
const PRERENDERED_ROOT_MARKER = '<div id="root"><main>';
const SPA_EMPTY_ROOT_MARKER = '<div id="root"></div>';

function request(path: string): Promise<Response> {
  return env.ASSETS.fetch(new Request(`${BASE_URL}${path}`));
}

describe("prerendered docs served from Cloudflare static assets (#BIT-417)", () => {
  it.each([
    ["/docs", `${SITE_ORIGIN}/docs`],
    ["/docs/getting-started/overview", `${SITE_ORIGIN}/docs/getting-started/overview`],
  ])("serves the prerendered page for %s instead of the SPA shell", async (path, canonicalUrl) => {
    const res = await request(path);
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    expect(html).toContain(`<link rel="canonical" href="${canonicalUrl}">`);
    expect(html).toContain(PRERENDERED_ROOT_MARKER);
    expect(html).not.toContain(SPA_EMPTY_ROOT_MARKER);
  });

  it.each(["/llms.txt", "/docs/llms.txt"])("serves %s as plain text", async (path) => {
    const res = await request(path);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await res.text()).toMatch(/^# /);
  });
});
