import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  DEFAULT_SITE_DIR,
  DOCS_SECTIONS,
  REPO_ROOT,
  VIRTUAL_MANIFEST_ID,
  VIRTUAL_PAGE_PREFIX,
  VIRTUAL_VERSION_PREFIX,
  buildSearchIndex,
  createHeadingSlugger,
  extractHeadings,
  loadDocs,
  loadDocsVirtualModule,
  loadVersionsConfig,
  parseFrontmatter,
  renderLlmsFullTxt,
  renderLlmsTxt,
  resolveDocsTextAsset,
  resolveDocsVirtualId,
  slugifyHeading,
} from "./load-docs.mjs";
import { snapshotDocs } from "./snapshot.mjs";

function createFixtureSite(afterCleanupList, { packageVersion = "0.9.0", versionsConfig, files } = {}) {
  const root = mkdtempSync(join(tmpdir(), "bitig-docs-test-"));
  afterCleanupList.push(root);

  const siteDir = join(root, "docs", "site");
  mkdirSync(siteDir, { recursive: true });

  const packagePath = join(root, "package.json");
  writeFileSync(packagePath, `${JSON.stringify({ name: "bitig", version: packageVersion }, null, 2)}\n`, "utf8");

  const resolvedVersions = versionsConfig ?? {
    latest: "v0",
    versions: [{ id: "v0", label: "v0.x", status: "latest", dir: "current" }],
  };
  writeFileSync(join(siteDir, "versions.json"), `${JSON.stringify(resolvedVersions, null, 2)}\n`, "utf8");

  const resolvedFiles = files ?? {
    "current/index.md": [
      "---",
      "title: Bitig Docs",
      "description: Overview of Bitig documentation.",
      "section: overview",
      "order: 0",
      "summary: Short overview summary.",
      "keywords: [bitig, mcp]",
      "---",
      "",
      "## Quick Links",
      "",
      "Read [Overview](/docs/getting-started/overview#core-concepts) or jump to [Quick Links](#quick-links).",
      "",
    ].join("\n"),
    "current/getting-started/overview.md": [
      "---",
      "title: Overview",
      "description: How Bitig works across local Markdown and Cloudflare.",
      "section: getting-started",
      "order: 10",
      "keywords:",
      "  - architecture",
      "  - xdg",
      "---",
      "",
      "## Core Concepts",
      "",
      "Return to [Docs Home](/docs) or fetch [llms.txt](/docs/llms.txt) and [raw Markdown](/docs/index.md).",
      "",
    ].join("\n"),
  };

  for (const [relPath, content] of Object.entries(resolvedFiles)) {
    const fullPath = join(siteDir, relPath);
    mkdirSync(join(fullPath, ".."), { recursive: true });
    writeFileSync(fullPath, content, "utf8");
  }

  return { root, siteDir, packagePath };
}

describe("repository docs/site seed", () => {
  it("loads and validates the live docs/site directory against root package.json", () => {
    const docs = loadDocs({ siteDir: DEFAULT_SITE_DIR, repoRoot: REPO_ROOT });
    assert.equal(docs.latest, "v0");
    assert.equal(docs.versions.length, 1);
    assert.equal(docs.sections, DOCS_SECTIONS);

    const v0 = docs.versionsById.v0;
    assert.ok(v0);
    assert.equal(v0.overview.slug, "");
    assert.equal(v0.overview.path, "/docs");
    assert.equal(v0.overview.rawMarkdownPath, "/docs/index.md");
    assert.equal(v0.overview.sourcePath, "docs/site/current/index.md");
    assert.ok(v0.overview.headings.length >= 2);
  });
});

describe("parseFrontmatter", () => {
  it("parses required fields, folded scalars, and inline/block keywords", () => {
    const raw = [
      "---",
      'title: "Connect Agents"',
      "description: >-",
      "  Configure MCP clients",
      "  across editors.",
      "section: getting-started",
      "order: 40",
      "summary: 'Editor setup for Claude, Cursor, and ''bitig'' CLI.'",
      "keywords: [mcp, 'claude code', \"cursor\"]",
      "---",
      "",
      "## Setup",
      "",
      "Body text.",
    ].join("\n");

    const { frontmatter, body } = parseFrontmatter(raw, {
      fileLabel: "connect-agents.md",
      expectedSection: "getting-started",
    });

    assert.deepEqual(frontmatter, {
      title: "Connect Agents",
      description: "Configure MCP clients across editors.",
      section: "getting-started",
      order: 40,
      summary: "Editor setup for Claude, Cursor, and 'bitig' CLI.",
      keywords: ["mcp", "claude code", "cursor"],
    });
    assert.equal(body, "## Setup\n\nBody text.");
  });

  it("rejects missing delimiters, missing required fields, non-numeric order, and unknown keys", () => {
    assert.throws(() => parseFrontmatter("# No frontmatter\n"), /missing opening YAML frontmatter/);
    assert.throws(() => parseFrontmatter("---\ntitle: Oops\n"), /missing closing YAML frontmatter/);
    assert.throws(
      () => parseFrontmatter(["---", "title: Only Title", "section: features", "order: 10", "---", ""].join("\n")),
      /missing required frontmatter field "description"/,
    );
    assert.throws(
      () =>
        parseFrontmatter(
          ["---", "title: T", "description: D", "section: features", "order: ten", "---", ""].join("\n"),
        ),
      /frontmatter "order" must be a finite number/,
    );
    assert.throws(
      () =>
        parseFrontmatter(
          ["---", "title: T", "description: D", "section: features", "order: 10", "author: bot", "---", ""].join("\n"),
        ),
      /unknown frontmatter field "author"/,
    );
    assert.throws(
      () =>
        parseFrontmatter(
          ["---", "title: T", "description: D", "section: tutorials", "order: 10", "---", ""].join("\n"),
          {
            expectedSection: "features",
          },
        ),
      /frontmatter section "tutorials" must match "features"/,
    );
  });
});

describe("heading slugging and outline extraction", () => {
  it("strips inline formatting, ignores fenced code blocks, and deduplicates repeated headings", () => {
    assert.equal(slugifyHeading("Using `bitig mcp` & **T3** Hosts!"), "using-bitig-mcp-t3-hosts");
    assert.equal(slugifyHeading("???"), "section");

    const slug = createHeadingSlugger();
    assert.equal(slug("Example"), "example");
    assert.equal(slug("Example 1"), "example-1");
    assert.equal(slug("Example"), "example-2");

    const markdown = [
      "# Ignored H1",
      "",
      "## Getting `bitig` Running ##",
      "",
      "````markdown",
      "## Fake Heading Inside Four-Backtick Fence",
      "```bash",
      "### Also Inside Fence",
      "```",
      "````",
      "",
      "~~~yaml",
      "## Fake Heading Inside Tilde Fence",
      "~~~",
      "",
      "### [Step 1](/docs): Verify Connection",
      "### Parameters",
      "### Parameters",
      "#### Ignored H4",
    ].join("\n");

    assert.deepEqual(extractHeadings(markdown), [
      { level: 2, text: "Getting bitig Running", id: "getting-bitig-running" },
      { level: 3, text: "Step 1: Verify Connection", id: "step-1-verify-connection" },
      { level: 3, text: "Parameters", id: "parameters" },
      { level: 3, text: "Parameters", id: "parameters-1" },
    ]);
  });
});

describe("loadDocs ordering, search index, and validation", () => {
  const roots = [];
  after(() => {
    for (const dir of roots) rmSync(dir, { recursive: true, force: true });
  });

  it("orders sections canonically and sorts pages deterministically by (order, slug)", () => {
    const { root, siteDir, packagePath } = createFixtureSite(roots, {
      files: {
        "current/index.md": [
          "---",
          "title: Docs Home",
          "description: Root landing page.",
          "section: overview",
          "order: 0",
          "---",
          "## Welcome",
        ].join("\n"),
        "current/reference/cli.md": [
          "---",
          "title: CLI Reference",
          "description: CLI flags.",
          "section: reference",
          "order: 10",
          "---",
          "## Commands",
        ].join("\n"),
        "current/features/zeta.md": [
          "---",
          "title: Zeta Feature",
          "description: Tied order zeta.",
          "section: features",
          "order: 20",
          "---",
          "## Zeta",
        ].join("\n"),
        "current/features/alpha.md": [
          "---",
          "title: Alpha Feature",
          "description: Tied order alpha.",
          "section: features",
          "order: 20",
          "---",
          "## Alpha",
        ].join("\n"),
        "current/features/first.md": [
          "---",
          "title: First Feature",
          "description: Lower order.",
          "section: features",
          "order: 10",
          "---",
          "## First",
        ].join("\n"),
      },
    });

    const docs = loadDocs({ siteDir, packagePath, repoRoot: root });
    const nav = docs.navigation.v0;

    assert.deepEqual(
      nav.sections.map((section) => section.id),
      ["getting-started", "features", "tutorials", "reference"],
    );
    assert.deepEqual(
      nav.sections.find((section) => section.id === "features").items.map((item) => item.slug),
      ["features/first", "features/alpha", "features/zeta"],
    );
    assert.deepEqual(
      nav.flatPages.map((item) => item.slug),
      ["", "features/first", "features/alpha", "features/zeta", "reference/cli"],
    );

    const rebuiltIndex = buildSearchIndex(docs.versionsById.v0.pages);
    assert.deepEqual(docs.searchIndexes.v0, rebuiltIndex);
    assert.equal(docs.searchIndexes.v0[1].sectionLabel, "Features");
  });

  it("ignores fake links inside code blocks and inline code, and rejects broken links and anchors", () => {
    const { root, siteDir, packagePath } = createFixtureSite(roots, {
      files: {
        "current/index.md": [
          "---",
          "title: Docs Home",
          "description: Root landing page.",
          "section: overview",
          "order: 0",
          "---",
          "",
          "## Valid Anchor",
          "",
          "Inline code `[ignored](/docs/does/not-exist)` and [ref-link][home-ref].",
          "",
          "```md",
          "[also ignored](/docs/missing/page#nope)",
          "```",
          "",
          "[home-ref]: /docs/v0#valid-anchor",
        ].join("\n"),
      },
    });

    assert.doesNotThrow(() => loadDocs({ siteDir, packagePath, repoRoot: root }));

    // Broken page link
    writeFileSync(
      join(siteDir, "current", "index.md"),
      [
        "---",
        "title: Docs Home",
        "description: Root.",
        "section: overview",
        "order: 0",
        "---",
        "[Broken](/docs/features/missing)",
      ].join("\n"),
    );
    assert.throws(() => loadDocs({ siteDir, packagePath, repoRoot: root }), /broken internal docs link/);

    // Broken same-page anchor
    writeFileSync(
      join(siteDir, "current", "index.md"),
      [
        "---",
        "title: Docs Home",
        "description: Root.",
        "section: overview",
        "order: 0",
        "---",
        "## Real Heading",
        "[Bad Anchor](#wrong-heading)",
      ].join("\n"),
    );
    assert.throws(() => loadDocs({ siteDir, packagePath, repoRoot: root }), /does not match any h2\/h3 heading/);

    // Cross-version link that does not resolve in v0
    writeFileSync(
      join(siteDir, "current", "index.md"),
      [
        "---",
        "title: Docs Home",
        "description: Root.",
        "section: overview",
        "order: 0",
        "---",
        "[Other Version](/docs/v2/getting-started/overview)",
      ].join("\n"),
    );
    assert.throws(() => loadDocs({ siteDir, packagePath, repoRoot: root }), /does not resolve in version "v0"/);
  });

  it("verifies versions.json latest matches root package.json major", () => {
    const { root, siteDir, packagePath } = createFixtureSite(roots, { packageVersion: "1.2.0" });
    assert.throws(
      () => loadVersionsConfig({ siteDir, packagePath }),
      /latest "v0" does not match package\.json version "1\.2\.0" \(expected "v1"\)/,
    );
    assert.throws(() => loadDocs({ siteDir, packagePath, repoRoot: root }), /expected "v1"/);
  });

  it("rejects unknown section directories and non-kebab filenames", () => {
    const { root, siteDir, packagePath } = createFixtureSite(roots, {
      files: {
        "current/index.md": "---\ntitle: Home\ndescription: D\nsection: overview\norder: 0\n---\n",
        "current/blog/post.md": "---\ntitle: Post\ndescription: D\nsection: blog\norder: 1\n---\n",
      },
    });
    assert.throws(() => loadDocs({ siteDir, packagePath, repoRoot: root }), /unknown docs section directory "blog"/);
  });
});

describe("llms.txt, raw Markdown asset resolution, and virtual modules", () => {
  const roots = [];
  after(() => {
    for (const dir of roots) rmSync(dir, { recursive: true, force: true });
  });

  it("renders llms.txt, llms-full.txt, raw Markdown assets, and virtual module code", () => {
    const { root, siteDir, packagePath } = createFixtureSite(roots);
    const docs = loadDocs({ siteDir, packagePath, repoRoot: root });

    const llms = renderLlmsTxt(docs);
    assert.match(llms, /# Bitig Documentation \(v0\.x\)/);
    assert.match(llms, /\[Bitig Docs\]\(\/docs\/index\.md\): Short overview summary\./);
    assert.match(llms, /\[Overview\]\(\/docs\/getting-started\/overview\.md\)/);

    const llmsFull = renderLlmsFullTxt(docs);
    assert.match(llmsFull, /URL: \/docs\nSource: \/docs\/index\.md/);
    assert.match(llmsFull, /URL: \/docs\/getting-started\/overview/);

    assert.equal(resolveDocsTextAsset(docs, "/llms.txt")?.body, llms);
    assert.equal(resolveDocsTextAsset(docs, "/docs/llms.txt")?.body, llms);
    assert.equal(resolveDocsTextAsset(docs, "/docs/llms-full.txt")?.body, llmsFull);
    assert.equal(resolveDocsTextAsset(docs, "/docs/v0/llms.txt")?.status, 200);
    assert.equal(resolveDocsTextAsset(docs, "/docs/index.md")?.contentType, "text/markdown; charset=utf-8");
    assert.match(
      resolveDocsTextAsset(docs, "/docs/getting-started/overview.md")?.body ?? "",
      /section: getting-started/,
    );
    assert.equal(resolveDocsTextAsset(docs, "/docs/getting-started/missing.md")?.status, 404);
    assert.equal(resolveDocsTextAsset(docs, "/docs/getting-started/overview"), null);
    assert.equal(resolveDocsTextAsset(docs, "/app"), null);

    const resolvedManifest = resolveDocsVirtualId(VIRTUAL_MANIFEST_ID);
    const resolvedPage = resolveDocsVirtualId(`${VIRTUAL_PAGE_PREFIX}v0/getting-started/overview`);
    const resolvedVersion = resolveDocsVirtualId(`${VIRTUAL_VERSION_PREFIX}v0`);
    assert.equal(resolveDocsVirtualId("react"), null);

    assert.match(loadDocsVirtualModule(docs, resolvedManifest) ?? "", /export const docsManifest =/);
    assert.match(loadDocsVirtualModule(docs, resolvedPage) ?? "", /"slug": "getting-started\/overview"/);
    assert.match(loadDocsVirtualModule(docs, resolvedVersion) ?? "", /virtual:bitig-docs-page\/v0\/index/);
  });
});

describe("snapshotDocs", () => {
  const roots = [];
  after(() => {
    for (const dir of roots) rmSync(dir, { recursive: true, force: true });
  });

  it("freezes current/ into archive/<prevMajor>/ and advances versions.json on major bump", () => {
    const { root, siteDir, packagePath } = createFixtureSite(roots, { packageVersion: "0.9.0" });

    // Refuses without major bump or explicit nextVersion
    assert.throws(
      () => snapshotDocs({ siteDir, packagePath, repoRoot: root }),
      /already matches package\.json "0\.9\.0"/,
    );

    // Bump fixture package.json to 1.0.0
    writeFileSync(packagePath, `${JSON.stringify({ name: "bitig", version: "1.0.0" }, null, 2)}\n`, "utf8");

    // Dry-run writes nothing
    const preview = snapshotDocs({ siteDir, packagePath, repoRoot: root, dryRun: true });
    assert.equal(preview.dryRun, true);
    assert.equal(preview.archivedVersion, "v0");
    assert.equal(preview.latestVersion, "v1");
    assert.equal(JSON.parse(readFileSync(join(siteDir, "versions.json"), "utf8")).latest, "v0");

    // Real snapshot freezes archive/v0 and advances latest to v1
    const applied = snapshotDocs({ siteDir, packagePath, repoRoot: root });
    assert.equal(applied.dryRun, false);
    assert.equal(applied.archivedVersion, "v0");
    assert.equal(applied.latestVersion, "v1");

    // Mutate v1 current/ without affecting frozen archive/v0/
    rmSync(join(siteDir, "current", "getting-started", "overview.md"));
    writeFileSync(
      join(siteDir, "current", "index.md"),
      [
        "---",
        "title: Bitig v1 Docs",
        "description: Updated v1 landing page.",
        "section: overview",
        "order: 0",
        "---",
        "",
        "## What Changed in v1",
        "",
        "Jump to [What Changed in v1](#what-changed-in-v1).",
      ].join("\n"),
      "utf8",
    );

    const docs = loadDocs({ siteDir, packagePath, repoRoot: root });
    assert.equal(docs.latest, "v1");
    assert.deepEqual(
      docs.versions.map((v) => ({ id: v.id, status: v.status, dir: v.dir })),
      [
        { id: "v1", status: "latest", dir: "current" },
        { id: "v0", status: "archived", dir: "archive/v0" },
      ],
    );
    // Archived v0 still has its frozen page and versioned canonical path
    assert.equal(
      docs.versionsById.v0.pagesBySlug["getting-started/overview"].path,
      "/docs/v0/getting-started/overview",
    );
    assert.equal(docs.versionsById.v1.pagesBySlug["getting-started/overview"], undefined);
  });
});

describe("Vite plugin integration (apps/web/vite.config.ts)", () => {
  it("exposes virtual:bitig-docs-manifest, lazy page loaders, and dev middleware in Vite", () => {
    const probeScript = [
      'import assert from "node:assert/strict";',
      'import { build, createServer } from "vite";',
      "const server = await createServer({",
      '  configFile: "./vite.config.ts",',
      '  appType: "custom",',
      "  server: { middlewareMode: true },",
      "  optimizeDeps: { noDiscovery: true },",
      "});",
      "try {",
      '  const mod = await server.ssrLoadModule("virtual:bitig-docs-manifest");',
      '  assert.equal(mod.docsManifest.latest, "v0");',
      '  const page = await mod.loadDocsPage("v0");',
      '  assert.equal(page.slug, "");',
      '  assert.equal(page.path, "/docs");',
      "  assert.ok(page.body.length > 0);",
      "  const callMiddleware = (url) => new Promise((resolve, reject) => {",
      "    const headers = new Map();",
      "    const req = { method: 'GET', url, headers: {} };",
      "    const res = {",
      "      statusCode: 200,",
      "      getHeader(k) { return headers.get(k.toLowerCase()); },",
      "      setHeader(k, v) { headers.set(k.toLowerCase(), v); },",
      "      end(body = '') { resolve({ status: this.statusCode, type: headers.get('content-type'), body }); },",
      "    };",
      "    server.middlewares.handle(req, res, (err) => err ? reject(err) : resolve(null));",
      "  });",
      '  const llms = await callMiddleware("/llms.txt");',
      "  assert.equal(llms.status, 200);",
      "  assert.match(llms.body, /# Bitig Documentation/);",
      '  const rawMd = await callMiddleware("/docs/index.md");',
      "  assert.equal(rawMd.status, 200);",
      "  assert.match(rawMd.type, /text\\/markdown/);",
      '  const missingMd = await callMiddleware("/docs/nope.md");',
      "  assert.equal(missingMd.status, 404);",
      '  const spaPassthrough = await callMiddleware("/docs");',
      "  assert.equal(spaPassthrough, null);",
      "} finally {",
      "  await server.close();",
      "}",
      "const buildOutput = await build({",
      '  configFile: "./vite.config.ts",',
      '  logLevel: "silent",',
      "  build: {",
      "    write: false,",
      "    rollupOptions: {",
      '      input: "virtual:bitig-docs-manifest",',
      '      preserveEntrySignatures: "strict",',
      "    },",
      "  },",
      "});",
      "const outputs = Array.isArray(buildOutput) ? buildOutput.flatMap((o) => o.output) : buildOutput.output;",
      'const chunks = outputs.filter((item) => item.type === "chunk");',
      "const entryChunk = chunks.find((chunk) => chunk.isEntry);",
      "const dynamicChunks = chunks.filter((chunk) => chunk.isDynamicEntry);",
      "assert.ok(entryChunk, 'expected manifest entry chunk');",
      "assert.ok(dynamicChunks.length >= 1, 'expected lazy dynamic chunks for docs pages');",
      "assert.ok(!entryChunk.code.includes('Choosing a Deployment Mode deploys') && !entryChunk.code.includes('Old Turkic for _record_'), 'manifest entry chunk must not inline page Markdown bodies');",
      "assert.ok(dynamicChunks.some((chunk) => chunk.code.includes('Old Turkic for _record_')), 'dynamic page chunk must carry Markdown body');",
    ].join("\n");

    execFileSync(process.execPath, ["--input-type=module", "-e", probeScript], {
      cwd: join(REPO_ROOT, "apps", "web"),
      stdio: ["ignore", "pipe", "pipe"],
    });
  });
});
