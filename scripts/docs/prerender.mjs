import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_SITE_DIR, REPO_ROOT, loadDocs, renderLlmsFullTxt, renderLlmsTxt } from "./load-docs.mjs";

const DEFAULT_DIST_DIR = join(REPO_ROOT, "apps", "web", "dist");
const SITE_ORIGIN = "https://bitig.emre.xyz";

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderInline(markdown) {
  return escapeHtml(markdown)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\(([^\s)]+)\)/g, (_match, label, href) => {
      if (!/^https?:\/\//i.test(href) && !href.startsWith("/") && !href.startsWith("#")) return label;
      return `<a href="${escapeHtml(href)}">${label}</a>`;
    });
}

function renderMarkdown(body, headings) {
  const headingIds = new Map(headings.map(({ text, id }) => [text, id]));
  const blocks = body.trim().split(/\n\s*\n/);
  return blocks
    .map((block) => {
      const heading = /^(#{1,6})\s+(.+)$/.exec(block);
      if (heading) {
        const level = heading[1].length;
        const text = heading[2].replace(/\s+#+\s*$/, "");
        const tag = `h${String(level)}`;
        return `<${tag} id="${escapeHtml(headingIds.get(text) ?? "")}">${renderInline(text)}</${tag}>`;
      }
      if (/^```/.test(block)) {
        const code = block.replace(/^```[^\n]*\n?/, "").replace(/\n?```\s*$/, "");
        return `<pre><code>${escapeHtml(code)}</code></pre>`;
      }
      const listLines = block.split("\n");
      if (listLines.every((line) => /^\s*(?:[-*+] |\d+\. )/.test(line))) {
        const ordered = /^\s*\d+\. /.test(listLines[0]);
        const tag = ordered ? "ol" : "ul";
        const items = listLines
          .map((line) => `<li>${renderInline(line.replace(/^\s*(?:[-*+] |\d+\. )/, ""))}</li>`)
          .join("");
        return `<${tag}>${items}</${tag}>`;
      }
      if (/^---+$/.test(block.trim())) return "<hr>";
      return `<p>${renderInline(block.replaceAll("\n", " "))}</p>`;
    })
    .join("");
}

function pageHtml(template, page, { archived, canonicalUrl }) {
  const title = `${page.title} · Bitig Documentation`;
  const description = page.summary ?? page.description;
  const metadata = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">`,
    `<meta property="og:type" content="article">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}">`,
    `<meta name="twitter:card" content="summary">`,
    `<meta name="twitter:title" content="${escapeHtml(title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(description)}">`,
    ...(archived ? ['<meta name="robots" content="noindex">'] : []),
  ].join("\n    ");
  const root = `<main><article><header><h1>${escapeHtml(page.title)}</h1><p>${escapeHtml(page.description)}</p></header>${renderMarkdown(page.body, page.headings)}</article></main>`;
  const html = template
    .replace(/<title>[\s\S]*?<\/title>/i, "")
    .replace(/<meta\s+name="description"[^>]*>/i, "")
    // Function replacers keep `$&`, `$'` and similar sequences in page text literal.
    .replace(/<div id="root"><\/div>/, () => `<div id="root">${root}</div>`)
    .replace("</head>", () => `    ${metadata}\n  </head>`);
  if (!html.includes(`<link rel="canonical" href="${escapeHtml(canonicalUrl)}">`)) {
    throw new Error(`Could not inject canonical metadata for ${canonicalUrl} from template`);
  }
  if (/<script\b[^>]*>\s*[^<]/i.test(html)) throw new Error(`Inline script found while prerendering ${canonicalUrl}`);
  return html;
}

async function writeFileAt(distDir, outputPath, contents) {
  const filePath = join(distDir, outputPath.replace(/^\//, ""));
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, contents);
}

// Loader page paths already include the version segment for archived majors (e.g. /docs/v0/getting-started/overview),
// and version.pages already contains the overview (slug ""), so both are used as-is.
async function writeVersion({ docs, versionId, template, distDir, siteOrigin }) {
  const archived = versionId !== docs.latest;
  const version = docs.versionsById[versionId];
  for (const page of version.pages) {
    const canonicalUrl = new URL(page.path, siteOrigin).href;
    const html = pageHtml(template, page, { archived, canonicalUrl });
    await writeFileAt(distDir, `${page.path.slice(1)}/index.html`, html);
    await writeFileAt(distDir, page.rawMarkdownPath, page.rawMarkdown);
  }
  await writeFileAt(
    distDir,
    archived ? `docs/${versionId}/llms.txt` : "docs/llms.txt",
    renderLlmsTxt(docs, { versionId }),
  );
  if (!archived) {
    await writeFileAt(distDir, "docs/llms-full.txt", renderLlmsFullTxt(docs));
    await writeFileAt(distDir, "llms.txt", renderLlmsTxt(docs));
  }
  return version.pages.map((page) => page.path);
}

export async function prerenderDocs({
  distDir = DEFAULT_DIST_DIR,
  siteDir = DEFAULT_SITE_DIR,
  siteOrigin = SITE_ORIGIN,
  packagePath,
} = {}) {
  const docs = loadDocs({ siteDir, packagePath });
  const templatePath = join(distDir, "index.html");
  const template = await readFile(templatePath, "utf8");
  const latestPaths = await writeVersion({ docs, versionId: docs.latest, template, distDir, siteOrigin });
  for (const version of docs.versions) {
    if (version.id !== docs.latest) {
      await writeVersion({ docs, versionId: version.id, template, distDir, siteOrigin });
    }
  }
  const urls = [new URL("/", siteOrigin).href, ...latestPaths.map((path) => new URL(path, siteOrigin).href)];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${escapeHtml(url)}</loc></url>`).join("\n")}\n</urlset>\n`;
  await writeFileAt(distDir, "sitemap.xml", sitemap);
  return { pageCount: latestPaths.length, versionCount: docs.versions.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const result = await prerenderDocs();
  process.stdout.write(
    `Prerendered ${String(result.pageCount)} pages across ${String(result.versionCount)} docs version(s).\n`,
  );
}
