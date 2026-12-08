import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { DEFAULT_SITE_DIR, loadDocs } from "./load-docs.mjs";
import { prerenderDocs } from "./prerender.mjs";

const SITE_ORIGIN = "https://docs.test.example";
const TEMPLATE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <script type="module" crossorigin src="/assets/index-test.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-test.css">
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;
const INLINE_SCRIPT_PATTERN = /<script(?![^>]*\ssrc=)[^>]*>/i;

const cleanupRoots = [];
after(() => {
  for (const root of cleanupRoots) rmSync(root, { recursive: true, force: true });
});

function createWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "bitig-prerender-test-"));
  cleanupRoots.push(root);
  const distDir = join(root, "dist");
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(distDir, "index.html"), TEMPLATE_HTML, "utf8");
  return { root, distDir };
}

function readOutput(distDir, relativePath) {
  return readFileSync(join(distDir, relativePath), "utf8");
}

// Builds a site with a latest major (v1) and an archived major (v0) that both reuse the real docs content.
function createArchivedSite(root) {
  const siteDir = join(root, "docs", "site");
  const packagePath = join(root, "package.json");
  cpSync(join(DEFAULT_SITE_DIR, "current"), join(siteDir, "current"), { recursive: true });
  cpSync(join(DEFAULT_SITE_DIR, "current"), join(siteDir, "archive", "v0"), { recursive: true });
  writeFileSync(
    join(siteDir, "versions.json"),
    `${JSON.stringify(
      {
        latest: "v1",
        versions: [
          { id: "v1", label: "v1.x", status: "latest", dir: "current" },
          { id: "v0", label: "v0.x", status: "archived", dir: "archive/v0" },
        ],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  writeFileSync(packagePath, `${JSON.stringify({ name: "bitig", version: "1.0.0" }, null, 2)}\n`, "utf8");
  return { siteDir, packagePath };
}

describe("prerenderDocs against the real docs site", () => {
  it("emits CSP-safe HTML with page metadata and no inline scripts", async () => {
    const { distDir } = createWorkspace();
    await prerenderDocs({ distDir, siteOrigin: SITE_ORIGIN });

    const docs = loadDocs({ siteDir: DEFAULT_SITE_DIR });
    const latestPages = docs.versionsById[docs.latest].pages;
    const overviewHtml = readOutput(distDir, "docs/index.html");
    assert.match(overviewHtml, /<link rel="canonical" href="https:\/\/docs\.test\.example\/docs">/);
    assert.match(overviewHtml, /<meta name="description" content="[^"]+">/);
    assert.match(overviewHtml, /<meta property="og:title" content="[^"]+">/);
    assert.match(overviewHtml, /<meta name="twitter:card" content="summary">/);
    assert.doesNotMatch(overviewHtml, /name="robots"/);
    assert.match(overviewHtml, /<div id="root"><main><article>/);
    assert.match(overviewHtml, /<script type="module" crossorigin src="\/assets\/index-test\.js"><\/script>/);

    for (const page of latestPages) {
      const html = readOutput(distDir, page.path === "/docs" ? "docs/index.html" : `${page.path.slice(1)}/index.html`);
      assert.doesNotMatch(html, INLINE_SCRIPT_PATTERN, `inline script in ${page.path}`);
    }
  });

  it("writes llms.txt variants, raw Markdown and a sitemap of the latest routes", async () => {
    const { distDir } = createWorkspace();
    await prerenderDocs({ distDir, siteOrigin: SITE_ORIGIN });

    const docs = loadDocs({ siteDir: DEFAULT_SITE_DIR });
    const latestPages = docs.versionsById[docs.latest].pages;
    assert.match(readOutput(distDir, "llms.txt"), /^# /);
    assert.match(readOutput(distDir, "docs/llms.txt"), /^# /);
    assert.ok(readOutput(distDir, "docs/llms-full.txt").length > 0);
    for (const page of latestPages) {
      assert.ok(
        existsSync(join(distDir, page.rawMarkdownPath.slice(1))),
        `missing raw markdown ${page.rawMarkdownPath}`,
      );
    }

    const sitemap = readOutput(distDir, "sitemap.xml");
    const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    assert.equal(new Set(locations).size, locations.length, "sitemap lists a URL twice");
    assert.ok(locations.includes(`${SITE_ORIGIN}/`));
    for (const page of latestPages) {
      assert.ok(locations.includes(`${SITE_ORIGIN}${page.path}`), `sitemap misses ${page.path}`);
    }
    assert.ok(
      locations.every((location) => !location.includes("/docs/v")),
      "sitemap must not list archived routes",
    );
  });
});

describe("prerenderDocs with an archived major version", () => {
  it("writes archived pages under /docs/<version>/ marked noindex", async () => {
    const { root, distDir } = createWorkspace();
    const { siteDir, packagePath } = createArchivedSite(root);
    await prerenderDocs({ distDir, siteDir, packagePath, siteOrigin: SITE_ORIGIN });

    const archivedHtml = readOutput(distDir, "docs/v0/index.html");
    assert.match(archivedHtml, /<meta name="robots" content="noindex">/);
    assert.match(archivedHtml, /<link rel="canonical" href="https:\/\/docs\.test\.example\/docs\/v0">/);
    assert.doesNotMatch(readOutput(distDir, "docs/index.html"), /name="robots"/);
    assert.ok(existsSync(join(distDir, "docs/v0/llms.txt")));
  });

  it("keeps archived routes out of the latest sitemap", async () => {
    const { root, distDir } = createWorkspace();
    const { siteDir, packagePath } = createArchivedSite(root);
    await prerenderDocs({ distDir, siteDir, packagePath, siteOrigin: SITE_ORIGIN });

    assert.doesNotMatch(readOutput(distDir, "sitemap.xml"), /\/docs\/v0/);
  });
});
