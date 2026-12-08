// Shared versioned documentation loader, validator, search indexer, llms.txt renderer,
// and Vite virtual-module generator for docs/site/.
//
// Usage: node scripts/docs/load-docs.mjs [--check]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT_PACKAGE_PATH, SEMVER_CORE_PATTERN, readRootVersion } from "../release/version.mjs";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const DEFAULT_SITE_DIR = join(REPO_ROOT, "docs", "site");

export const DOCS_SECTIONS = Object.freeze([
  Object.freeze({ id: "getting-started", label: "Getting Started" }),
  Object.freeze({ id: "features", label: "Features" }),
  Object.freeze({ id: "tutorials", label: "Tutorials" }),
  Object.freeze({ id: "reference", label: "Reference" }),
]);

const SECTION_LABEL_BY_ID = new Map(DOCS_SECTIONS.map((section) => [section.id, section.label]));
const VERSION_ID_PATTERN = /^v(0|[1-9]\d*)$/;
const PAGE_FILE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_FRONTMATTER_KEYS = new Set(["title", "description", "section", "order", "summary", "keywords"]);

export const VIRTUAL_MANIFEST_ID = "virtual:bitig-docs-manifest";
export const VIRTUAL_PAGE_PREFIX = "virtual:bitig-docs-page/";
export const VIRTUAL_VERSION_PREFIX = "virtual:bitig-docs-version/";

const RESOLVED_VIRTUAL_PREFIX = "\0";

function toPosixPath(filePath) {
  return filePath.split(sep).join(posix.sep);
}

function formatSourcePath(filePath, repoRoot = REPO_ROOT) {
  const rel = toPosixPath(relative(repoRoot, filePath));
  return rel.startsWith("..") ? toPosixPath(filePath) : rel;
}

function unquoteYamlScalar(rawValue, fileLabel, key) {
  const trimmed = rawValue.trim();
  if (trimmed.startsWith('"')) {
    if (!trimmed.endsWith('"') || trimmed.length < 2) {
      throw new Error(`${fileLabel}: unterminated double-quoted string in frontmatter "${key}"`);
    }
    return trimmed.slice(1, -1).replace(/\\([\\"/nrt])/g, (_, ch) => {
      if (ch === "n") return "\n";
      if (ch === "r") return "\r";
      if (ch === "t") return "\t";
      return ch;
    });
  }
  if (trimmed.startsWith("'")) {
    if (!trimmed.endsWith("'") || trimmed.length < 2) {
      throw new Error(`${fileLabel}: unterminated single-quoted string in frontmatter "${key}"`);
    }
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseInlineFlowArray(rawValue, fileLabel, key) {
  const inner = rawValue.trim().slice(1, -1).trim();
  if (inner.length === 0) return [];
  const items = [];
  let current = "";
  let quote = null;
  let escaped = false;

  for (const ch of inner) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quote === '"' && ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote !== null) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      items.push(unquoteYamlScalar(current, fileLabel, key));
      current = "";
      continue;
    }
    current += ch;
  }

  if (quote !== null) {
    throw new Error(`${fileLabel}: unterminated quote inside frontmatter array "${key}"`);
  }
  items.push(unquoteYamlScalar(current, fileLabel, key));
  return items;
}

function parseScalarOrNumber(rawValue, fileLabel, key) {
  const trimmed = rawValue.trim();
  if (key === "order") {
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
      throw new Error(`${fileLabel}: frontmatter "order" must be a finite number, got ${JSON.stringify(trimmed)}`);
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${fileLabel}: frontmatter "order" must be a finite number`);
    }
    return parsed;
  }
  return unquoteYamlScalar(trimmed, fileLabel, key);
}

function parseYamlFrontmatterBlock(yamlText, fileLabel) {
  const lines = yamlText.split("\n");
  const data = {};
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      index += 1;
      continue;
    }
    const match = /^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/.exec(line);
    if (match === null) {
      throw new Error(`${fileLabel}: invalid frontmatter line ${String(index + 2)}: ${JSON.stringify(line)}`);
    }
    const key = match[1];
    const rest = (match[2] ?? "").trim();
    if (!ALLOWED_FRONTMATTER_KEYS.has(key)) {
      throw new Error(`${fileLabel}: unknown frontmatter field "${key}"`);
    }
    if (Object.hasOwn(data, key)) {
      throw new Error(`${fileLabel}: duplicate frontmatter field "${key}"`);
    }

    if (rest === "|" || rest === "|-" || rest === ">" || rest === ">-") {
      const folded = rest.startsWith(">");
      const blockLines = [];
      index += 1;
      while (index < lines.length) {
        const nextLine = lines[index] ?? "";
        if (nextLine.trim().length === 0) {
          blockLines.push("");
          index += 1;
          continue;
        }
        if (!/^\s+/.test(nextLine)) break;
        blockLines.push(nextLine.replace(/^\s{2}/, "").trimEnd());
        index += 1;
      }
      const joined = folded
        ? blockLines
            .join("\n")
            .replace(/([^\n])\n([^\n])/g, "$1 $2")
            .trim()
        : blockLines.join("\n").trim();
      data[key] = joined;
      continue;
    }

    if (rest.length === 0) {
      const listItems = [];
      index += 1;
      while (index < lines.length) {
        const nextLine = lines[index] ?? "";
        const nextTrimmed = nextLine.trim();
        if (nextTrimmed.length === 0 || nextTrimmed.startsWith("#")) {
          index += 1;
          continue;
        }
        const itemMatch = /^\s*-\s+(.+)$/.exec(nextLine);
        if (itemMatch === null) break;
        listItems.push(unquoteYamlScalar(itemMatch[1], fileLabel, key));
        index += 1;
      }
      data[key] = listItems;
      continue;
    }

    if (rest.startsWith("[")) {
      if (!rest.endsWith("]")) {
        throw new Error(`${fileLabel}: malformed inline array for frontmatter "${key}"`);
      }
      data[key] = parseInlineFlowArray(rest, fileLabel, key);
      index += 1;
      continue;
    }

    data[key] = parseScalarOrNumber(rest, fileLabel, key);
    index += 1;
  }

  return data;
}

/**
 * Parses and validates YAML frontmatter and returns `{ frontmatter, body }`.
 */
export function parseFrontmatter(rawMarkdown, { fileLabel = "markdown", expectedSection } = {}) {
  const normalized = rawMarkdown.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    throw new Error(`${fileLabel}: missing opening YAML frontmatter delimiter "---"`);
  }
  const endMarkerIndex = normalized.indexOf("\n---", 3);
  if (endMarkerIndex === -1) {
    throw new Error(`${fileLabel}: missing closing YAML frontmatter delimiter "---"`);
  }
  const afterEnd = endMarkerIndex + 4;
  const charAfterClose = normalized[afterEnd];
  if (charAfterClose !== undefined && charAfterClose !== "\n") {
    throw new Error(`${fileLabel}: closing frontmatter delimiter "---" must be on its own line`);
  }

  const yamlBlock = normalized.slice(4, endMarkerIndex);
  const rawBody = charAfterClose === "\n" ? normalized.slice(afterEnd + 1) : "";
  const parsed = parseYamlFrontmatterBlock(yamlBlock, fileLabel);

  for (const requiredKey of ["title", "description", "section", "order"]) {
    if (!Object.hasOwn(parsed, requiredKey)) {
      throw new Error(`${fileLabel}: missing required frontmatter field "${requiredKey}"`);
    }
  }

  if (typeof parsed.title !== "string" || parsed.title.trim().length === 0) {
    throw new Error(`${fileLabel}: frontmatter "title" must be a non-empty string`);
  }
  if (typeof parsed.description !== "string" || parsed.description.trim().length === 0) {
    throw new Error(`${fileLabel}: frontmatter "description" must be a non-empty string`);
  }
  if (typeof parsed.section !== "string" || parsed.section.trim().length === 0) {
    throw new Error(`${fileLabel}: frontmatter "section" must be a non-empty string`);
  }
  if (typeof parsed.order !== "number" || !Number.isFinite(parsed.order)) {
    throw new Error(`${fileLabel}: frontmatter "order" must be a finite number`);
  }

  const section = parsed.section.trim();
  if (expectedSection !== undefined && section !== expectedSection) {
    throw new Error(`${fileLabel}: frontmatter section "${section}" must match "${expectedSection}"`);
  }
  if (expectedSection === undefined && section !== "overview" && !SECTION_LABEL_BY_ID.has(section)) {
    throw new Error(
      `${fileLabel}: frontmatter section "${section}" must be "overview" or one of ${[...SECTION_LABEL_BY_ID.keys()].join(", ")}`,
    );
  }

  let summary;
  if (Object.hasOwn(parsed, "summary")) {
    if (typeof parsed.summary !== "string" || parsed.summary.trim().length === 0) {
      throw new Error(`${fileLabel}: frontmatter "summary" must be a non-empty string when present`);
    }
    summary = parsed.summary.trim();
  }

  let keywords = [];
  if (Object.hasOwn(parsed, "keywords")) {
    if (!Array.isArray(parsed.keywords)) {
      throw new Error(`${fileLabel}: frontmatter "keywords" must be a list of non-empty strings`);
    }
    keywords = parsed.keywords.map((entry) => {
      if (typeof entry !== "string" || entry.trim().length === 0) {
        throw new Error(`${fileLabel}: frontmatter "keywords" entries must be non-empty strings`);
      }
      return entry.trim();
    });
  }

  const frontmatter = {
    title: parsed.title.trim(),
    description: parsed.description.trim(),
    section,
    order: parsed.order,
    ...(summary !== undefined ? { summary } : {}),
    keywords,
  };

  return {
    frontmatter,
    body: rawBody.replace(/^\n+/, ""),
  };
}

function stripInlineMarkdown(rawText) {
  return rawText
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|~~|\*|_)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministically converts a Markdown heading label into an anchor slug ID.
 */
export function slugifyHeading(rawText) {
  const plain = stripInlineMarkdown(rawText);
  const slug = plain
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : "section";
}

/**
 * Creates a per-page heading slugger that appends `-1`, `-2`, ... to duplicate headings.
 */
export function createHeadingSlugger() {
  const usedIds = new Set();
  const nextSuffixByBase = new Map();

  return function slugHeading(rawText) {
    const base = slugifyHeading(rawText);
    if (!usedIds.has(base)) {
      usedIds.add(base);
      nextSuffixByBase.set(base, 1);
      return base;
    }
    let suffix = nextSuffixByBase.get(base) ?? 1;
    while (usedIds.has(`${base}-${String(suffix)}`)) {
      suffix += 1;
    }
    const candidate = `${base}-${String(suffix)}`;
    usedIds.add(candidate);
    nextSuffixByBase.set(base, suffix + 1);
    return candidate;
  };
}

function iterateNonCodeLines(markdownBody, onLine) {
  const lines = markdownBody.replace(/\r\n/g, "\n").split("\n");
  let activeFence = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1];
      if (activeFence === null) {
        activeFence = { char: marker[0], length: marker.length };
        continue;
      }
      if (marker[0] === activeFence.char && marker.length >= activeFence.length && /^ {0,3}[`~]+\s*$/.test(line)) {
        activeFence = null;
        continue;
      }
    }
    if (activeFence === null) {
      onLine(line, index + 1);
    }
  }
}

/**
 * Extracts `h2` and `h3` headings outside fenced code blocks with deterministic slug IDs.
 */
export function extractHeadings(markdownBody) {
  const slugHeading = createHeadingSlugger();
  const headings = [];

  iterateNonCodeLines(markdownBody, (line) => {
    const match = /^ {0,3}(#{2,3})\s+(.+?)(?:\s+#+\s*)?$/.exec(line);
    if (match === null) return;
    const level = match[1].length;
    const rawHeading = match[2];
    headings.push({
      level,
      text: stripInlineMarkdown(rawHeading),
      id: slugHeading(rawHeading),
    });
  });

  return headings;
}

function stripInlineCodeSpans(line) {
  return line.replace(/(`+)([\s\S]*?)\1/g, "");
}

function cleanLinkTarget(rawTarget) {
  const trimmed = rawTarget.trim();
  if (trimmed.startsWith("<")) {
    const closeIdx = trimmed.indexOf(">");
    if (closeIdx !== -1) {
      return trimmed.slice(1, closeIdx).trim();
    }
  }
  const spaceMatch = /^(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?$/.exec(trimmed);
  return spaceMatch !== null ? spaceMatch[1] : trimmed;
}

function extractMarkdownLinks(markdownBody) {
  const links = [];

  iterateNonCodeLines(markdownBody, (line, lineNumber) => {
    const scrubbed = stripInlineCodeSpans(line);

    const refDefMatch = /^ {0,3}\[[^\]]+\]:\s*(.+)$/.exec(scrubbed);
    if (refDefMatch !== null) {
      const target = cleanLinkTarget(refDefMatch[1]);
      if (target.length > 0) {
        links.push({ target, lineNumber });
      }
      return;
    }

    const inlinePattern = /(?<!!)\[[^\]]*\]\(([^)]+)\)/g;
    let match;
    while ((match = inlinePattern.exec(scrubbed)) !== null) {
      const target = cleanLinkTarget(match[1]);
      if (target.length > 0) {
        links.push({ target, lineNumber });
      }
    }
  });

  return links;
}

/**
 * Validates `docs/site/versions.json` and checks that `latest` matches `package.json`'s major (`v${major}`).
 */
export function loadVersionsConfig({
  siteDir = DEFAULT_SITE_DIR,
  packagePath = ROOT_PACKAGE_PATH,
  checkPackageMajor = true,
} = {}) {
  const versionsPath = join(siteDir, "versions.json");
  if (!existsSync(versionsPath)) {
    throw new Error(`Missing docs versions registry at ${versionsPath}`);
  }
  const parsed = JSON.parse(readFileSync(versionsPath, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${versionsPath}: expected a JSON object`);
  }

  const { latest, versions } = parsed;
  if (typeof latest !== "string" || !VERSION_ID_PATTERN.test(latest)) {
    throw new Error(`${versionsPath}: "latest" must match v<major> (e.g. "v0"), got ${JSON.stringify(latest)}`);
  }
  if (!Array.isArray(versions) || versions.length === 0) {
    throw new Error(`${versionsPath}: "versions" must be a non-empty array`);
  }

  const seenIds = new Set();
  let latestCount = 0;

  const normalizedVersions = versions.map((entry, idx) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`${versionsPath}: versions[${String(idx)}] must be an object`);
    }
    const { id, label, status, dir } = entry;
    if (typeof id !== "string" || !VERSION_ID_PATTERN.test(id)) {
      throw new Error(`${versionsPath}: versions[${String(idx)}].id must match v<major>, got ${JSON.stringify(id)}`);
    }
    if (seenIds.has(id)) {
      throw new Error(`${versionsPath}: duplicate version id "${id}"`);
    }
    seenIds.add(id);

    if (typeof label !== "string" || label.trim().length === 0) {
      throw new Error(`${versionsPath}: versions[${String(idx)}].label must be a non-empty string`);
    }
    if (status !== "latest" && status !== "archived") {
      throw new Error(`${versionsPath}: versions[${String(idx)}].status must be "latest" or "archived"`);
    }
    if (typeof dir !== "string" || dir.trim().length === 0) {
      throw new Error(`${versionsPath}: versions[${String(idx)}].dir must be a non-empty string`);
    }

    if (status === "latest") {
      latestCount += 1;
      if (id !== latest) {
        throw new Error(`${versionsPath}: latest version entry id "${id}" does not match latest "${latest}"`);
      }
      if (dir !== "current") {
        throw new Error(`${versionsPath}: latest version "${id}" must use dir "current", got "${dir}"`);
      }
    } else if (dir !== `archive/${id}`) {
      throw new Error(`${versionsPath}: archived version "${id}" must use dir "archive/${id}", got "${dir}"`);
    }

    return Object.freeze({
      id,
      label: label.trim(),
      status,
      dir,
    });
  });

  if (latestCount !== 1) {
    throw new Error(`${versionsPath}: expected exactly 1 entry with status "latest", found ${String(latestCount)}`);
  }

  if (checkPackageMajor) {
    const rootVersion = readRootVersion(packagePath);
    const majorMatch = SEMVER_CORE_PATTERN.exec(rootVersion);
    const expectedMajorId = `v${majorMatch[1]}`;
    if (latest !== expectedMajorId) {
      throw new Error(
        `${versionsPath}: latest "${latest}" does not match package.json version "${rootVersion}" (expected "${expectedMajorId}"). Run make docs-snapshot when cutting a major release.`,
      );
    }
  }

  return {
    latest,
    versions: Object.freeze(normalizedVersions),
  };
}

function collectVersionMarkdownFiles(versionDir, versionLabel) {
  if (!existsSync(versionDir) || !statSync(versionDir).isDirectory()) {
    throw new Error(`Docs directory for ${versionLabel} does not exist: ${versionDir}`);
  }

  const files = [];
  const rootEntries = readdirSync(versionDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of rootEntries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = join(versionDir, entry.name);

    if (entry.isFile()) {
      if (!entry.name.endsWith(".md")) continue;
      if (entry.name !== "index.md") {
        throw new Error(
          `${fullPath}: root Markdown files under a docs version directory must only be "index.md" (move section pages under ${[...SECTION_LABEL_BY_ID.keys()].join(", ")})`,
        );
      }
      files.push({
        fullPath,
        relativePath: "index.md",
        slug: "",
        expectedSection: "overview",
      });
      continue;
    }

    if (entry.isDirectory()) {
      const sectionId = entry.name;
      if (!SECTION_LABEL_BY_ID.has(sectionId)) {
        throw new Error(
          `${fullPath}: unknown docs section directory "${sectionId}" (expected one of ${[...SECTION_LABEL_BY_ID.keys()].join(", ")})`,
        );
      }
      const sectionEntries = readdirSync(fullPath, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      for (const child of sectionEntries) {
        if (child.name.startsWith(".")) continue;
        const childPath = join(fullPath, child.name);
        if (child.isDirectory()) {
          throw new Error(`${childPath}: nested subdirectories inside "${sectionId}/" are not supported`);
        }
        if (!child.isFile() || !child.name.endsWith(".md")) continue;
        const baseName = child.name.slice(0, -3);
        if (baseName === "index" || !PAGE_FILE_SLUG_PATTERN.test(baseName)) {
          throw new Error(
            `${childPath}: page filename "${child.name}" must be lowercase kebab-case (and not "index.md")`,
          );
        }
        files.push({
          fullPath: childPath,
          relativePath: `${sectionId}/${child.name}`,
          slug: `${sectionId}/${baseName}`,
          expectedSection: sectionId,
        });
      }
    }
  }

  if (!files.some((file) => file.slug === "")) {
    throw new Error(`${versionDir}: missing required version root "index.md"`);
  }

  return files;
}

function buildPagePaths(versionId, isLatest, slug) {
  const versionPrefix = isLatest ? "/docs" : `/docs/${versionId}`;
  if (slug === "") {
    return {
      path: versionPrefix,
      rawMarkdownPath: `${versionPrefix}/index.md`,
    };
  }
  return {
    path: `${versionPrefix}/${slug}`,
    rawMarkdownPath: `${versionPrefix}/${slug}.md`,
  };
}

function decodeAnchor(rawAnchor, fileLabel, target, lineNumber) {
  if (rawAnchor.length === 0) {
    throw new Error(`${fileLabel}:${String(lineNumber)}: empty hash anchor in link "${target}"`);
  }
  try {
    return decodeURIComponent(rawAnchor);
  } catch {
    throw new Error(`${fileLabel}:${String(lineNumber)}: malformed URI anchor in link "${target}"`);
  }
}

function validateVersionLinks(versionId, pagesBySlug) {
  for (const page of pagesBySlug.values()) {
    for (const { target, lineNumber } of page.links) {
      if (target.startsWith("#")) {
        const anchor = decodeAnchor(target.slice(1), page.sourcePath, target, lineNumber);
        if (!page.headingIds.has(anchor)) {
          throw new Error(
            `${page.sourcePath}:${String(lineNumber)}: anchor "${target}" does not match any h2/h3 heading on this page`,
          );
        }
        continue;
      }

      const isDocsLink =
        target === "/docs" || target.startsWith("/docs/") || target.startsWith("/docs#") || target.startsWith("/docs?");
      if (!isDocsLink) continue;

      const hashSplit = target.split("#");
      if (hashSplit.length > 2) {
        throw new Error(`${page.sourcePath}:${String(lineNumber)}: malformed multiple "#" in link "${target}"`);
      }
      const rawPathWithQuery = hashSplit[0];
      const rawAnchor = hashSplit.length === 2 ? hashSplit[1] : undefined;

      if (rawPathWithQuery.includes("?")) {
        throw new Error(
          `${page.sourcePath}:${String(lineNumber)}: unexpected query string in internal docs link "${target}"`,
        );
      }

      const normalizedPath =
        rawPathWithQuery.length > "/docs".length ? rawPathWithQuery.replace(/\/+$/, "") : rawPathWithQuery;

      let remainder = normalizedPath === "/docs" ? "" : normalizedPath.slice("/docs/".length);
      const firstSegment = remainder.split("/")[0] ?? "";
      if (VERSION_ID_PATTERN.test(firstSegment)) {
        if (firstSegment !== versionId) {
          throw new Error(
            `${page.sourcePath}:${String(lineNumber)}: internal link "${target}" targets "${firstSegment}", which does not resolve in version "${versionId}"`,
          );
        }
        remainder = remainder.slice(firstSegment.length).replace(/^\/+/, "");
      }

      if (remainder === "llms.txt" || remainder === "llms-full.txt") {
        if (rawAnchor !== undefined) {
          throw new Error(
            `${page.sourcePath}:${String(lineNumber)}: "${target}" cannot include an anchor on a plain-text llms endpoint`,
          );
        }
        continue;
      }

      const isRawMarkdownTarget = remainder.endsWith(".md");
      let targetSlug = remainder;
      if (isRawMarkdownTarget) {
        const withoutExt = remainder.slice(0, -3);
        targetSlug = withoutExt === "index" ? "" : withoutExt;
      } else if (remainder === "index") {
        throw new Error(
          `${page.sourcePath}:${String(lineNumber)}: use "/docs" (or "/docs/index.md") instead of "/docs/index"`,
        );
      }

      const targetPage = pagesBySlug.get(targetSlug);
      if (targetPage === undefined) {
        throw new Error(
          `${page.sourcePath}:${String(lineNumber)}: broken internal docs link "${target}" (no page "${targetSlug || "index"}" in version "${versionId}")`,
        );
      }

      if (rawAnchor !== undefined) {
        if (isRawMarkdownTarget) {
          throw new Error(
            `${page.sourcePath}:${String(lineNumber)}: raw Markdown link "${target}" should not include an HTML heading anchor`,
          );
        }
        const anchor = decodeAnchor(rawAnchor, page.sourcePath, target, lineNumber);
        if (!targetPage.headingIds.has(anchor)) {
          throw new Error(
            `${page.sourcePath}:${String(lineNumber)}: broken anchor "#${anchor}" in link "${target}" (target page "${targetPage.sourcePath}" has no matching h2/h3 heading)`,
          );
        }
      }
    }
  }
}

/**
 * Builds the lightweight search index for a single loaded version.
 */
export function buildSearchIndex(flatPages) {
  return flatPages.map((page) => ({
    slug: page.slug,
    title: page.title,
    description: page.description,
    ...(page.summary !== undefined ? { summary: page.summary } : {}),
    section: page.section,
    sectionLabel: page.section === "overview" ? "Overview" : (SECTION_LABEL_BY_ID.get(page.section) ?? page.section),
    headings: page.headings,
    keywords: page.keywords,
    path: page.path,
  }));
}

function toNavItem(page) {
  return {
    slug: page.slug,
    title: page.title,
    description: page.description,
    ...(page.summary !== undefined ? { summary: page.summary } : {}),
    section: page.section,
    order: page.order,
    path: page.path,
    rawMarkdownPath: page.rawMarkdownPath,
    sourcePath: page.sourcePath,
  };
}

function toPageContent(page) {
  return {
    ...toNavItem(page),
    version: page.version,
    keywords: page.keywords,
    headings: page.headings,
    body: page.body,
    rawMarkdown: page.rawMarkdown,
  };
}

/**
 * Loads, parses, sorts, indexes, and validates all documentation versions under `siteDir`.
 */
export function loadDocs({
  siteDir = DEFAULT_SITE_DIR,
  packagePath = ROOT_PACKAGE_PATH,
  repoRoot = REPO_ROOT,
  checkPackageMajor = true,
} = {}) {
  const { latest, versions } = loadVersionsConfig({ siteDir, packagePath, checkPackageMajor });

  const versionsById = {};
  const navigation = {};
  const searchIndexes = {};

  for (const versionInfo of versions) {
    const isLatest = versionInfo.id === latest;
    const versionDir = resolve(siteDir, versionInfo.dir);
    const discoveredFiles = collectVersionMarkdownFiles(versionDir, versionInfo.id);

    const pagesBySlug = new Map();
    for (const file of discoveredFiles) {
      if (pagesBySlug.has(file.slug)) {
        throw new Error(`${file.fullPath}: duplicate docs slug "${file.slug}" in version "${versionInfo.id}"`);
      }
      const rawMarkdown = readFileSync(file.fullPath, "utf8");
      const sourcePath = formatSourcePath(file.fullPath, repoRoot);
      const { frontmatter, body } = parseFrontmatter(rawMarkdown, {
        fileLabel: sourcePath,
        expectedSection: file.expectedSection,
      });
      const headings = extractHeadings(body);
      const headingIds = new Set(headings.map((heading) => heading.id));
      const links = extractMarkdownLinks(body);
      const { path, rawMarkdownPath } = buildPagePaths(versionInfo.id, isLatest, file.slug);

      pagesBySlug.set(file.slug, {
        version: versionInfo.id,
        slug: file.slug,
        title: frontmatter.title,
        description: frontmatter.description,
        ...(frontmatter.summary !== undefined ? { summary: frontmatter.summary } : {}),
        section: frontmatter.section,
        order: frontmatter.order,
        keywords: frontmatter.keywords,
        headings,
        headingIds,
        links,
        path,
        rawMarkdownPath,
        sourcePath,
        body,
        rawMarkdown,
      });
    }

    validateVersionLinks(versionInfo.id, pagesBySlug);

    const overviewPage = pagesBySlug.get("");
    const sections = DOCS_SECTIONS.map((sectionDef) => {
      const sectionPages = [...pagesBySlug.values()]
        .filter((page) => page.section === sectionDef.id)
        .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
      return {
        id: sectionDef.id,
        label: sectionDef.label,
        items: sectionPages.map(toNavItem),
        pages: sectionPages.map(toPageContent),
      };
    });

    const orderedFullPages = [toPageContent(overviewPage), ...sections.flatMap((section) => section.pages)];
    const flatNavPages = orderedFullPages.map(toNavItem);
    const pageRecord = Object.fromEntries(orderedFullPages.map((page) => [page.slug, page]));
    const searchIndex = buildSearchIndex(orderedFullPages);

    navigation[versionInfo.id] = {
      version: versionInfo.id,
      overview: toNavItem(overviewPage),
      sections: sections.map(({ id, label, items }) => ({ id, label, items })),
      flatPages: flatNavPages,
    };
    searchIndexes[versionInfo.id] = searchIndex;
    versionsById[versionInfo.id] = {
      info: versionInfo,
      overview: toPageContent(overviewPage),
      sections,
      pages: orderedFullPages,
      pagesBySlug: pageRecord,
      navigation: navigation[versionInfo.id],
      searchIndex,
    };
  }

  return {
    latest,
    versions,
    sections: DOCS_SECTIONS,
    navigation,
    searchIndexes,
    versionsById,
    manifest: {
      latest,
      versions,
      navigation,
      searchIndexes,
    },
  };
}

/**
 * Renders the AI-readable `llms.txt` index for the given version (defaults to `docs.latest`).
 */
export function renderLlmsTxt(docs, { versionId = docs.latest } = {}) {
  const versionData = docs.versionsById[versionId];
  if (versionData === undefined) {
    throw new Error(`Unknown docs version "${versionId}"`);
  }
  const isLatest = versionId === docs.latest;
  const fullTxtPath = isLatest ? "/docs/llms-full.txt" : `/docs/${versionId}/llms-full.txt`;
  const overviewBlurb = versionData.overview.summary ?? versionData.overview.description;

  const lines = [
    `# Bitig Documentation (${versionData.info.label})`,
    "",
    `> ${overviewBlurb}`,
    "",
    `Full single-file documentation: [llms-full.txt](${fullTxtPath})`,
    "",
    "## Overview",
    "",
    `- [${versionData.overview.title}](${versionData.overview.rawMarkdownPath}): ${overviewBlurb}`,
  ];

  for (const section of versionData.sections) {
    if (section.pages.length === 0) continue;
    lines.push("", `## ${section.label}`, "");
    for (const page of section.pages) {
      const blurb = page.summary ?? page.description;
      lines.push(`- [${page.title}](${page.rawMarkdownPath}): ${blurb}`);
    }
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Renders the concatenated `llms-full.txt` reference for the given version (defaults to `docs.latest`).
 */
export function renderLlmsFullTxt(docs, { versionId = docs.latest } = {}) {
  const versionData = docs.versionsById[versionId];
  if (versionData === undefined) {
    throw new Error(`Unknown docs version "${versionId}"`);
  }
  const overviewBlurb = versionData.overview.summary ?? versionData.overview.description;

  const blocks = [`# Bitig Documentation (${versionData.info.label}) — Full Reference`, "", `> ${overviewBlurb}`];

  for (const page of versionData.pages) {
    blocks.push(
      "",
      "---",
      "",
      `# ${page.title}`,
      "",
      `URL: ${page.path}`,
      `Source: ${page.rawMarkdownPath}`,
      `Description: ${page.description}`,
      "",
      page.body.trimEnd(),
    );
  }

  blocks.push("");
  return blocks.join("\n");
}

/**
 * Resolves `/llms.txt`, `/docs/llms.txt`, `/docs/llms-full.txt`, per-version `llms*.txt`,
 * and `/docs/**\/*.md` requests for Vite dev middleware (and build/test consumers).
 * Returns `null` for SPA HTML routes so Vite handles them normally.
 */
export function resolveDocsTextAsset(docs, requestUrl) {
  const pathname = (requestUrl.split("?")[0] ?? "/").replace(/\/{2,}/g, "/");

  if (pathname === "/llms.txt" || pathname === "/docs/llms.txt") {
    return {
      status: 200,
      contentType: "text/plain; charset=utf-8",
      body: renderLlmsTxt(docs, { versionId: docs.latest }),
    };
  }

  if (pathname === "/docs/llms-full.txt") {
    return {
      status: 200,
      contentType: "text/plain; charset=utf-8",
      body: renderLlmsFullTxt(docs, { versionId: docs.latest }),
    };
  }

  if (!pathname.startsWith("/docs/")) {
    return null;
  }

  const remainder = pathname.slice("/docs/".length);
  const parts = remainder.split("/");
  const maybeVersion = parts[0] ?? "";
  let versionId = docs.latest;
  let subPath = remainder;

  if (VERSION_ID_PATTERN.test(maybeVersion)) {
    versionId = maybeVersion;
    subPath = parts.slice(1).join("/");
  }

  if (subPath === "llms.txt" || subPath === "llms-full.txt") {
    if (docs.versionsById[versionId] === undefined) {
      return {
        status: 404,
        contentType: "text/plain; charset=utf-8",
        body: `Unknown documentation version "${versionId}".\n`,
      };
    }
    return {
      status: 200,
      contentType: "text/plain; charset=utf-8",
      body: subPath === "llms.txt" ? renderLlmsTxt(docs, { versionId }) : renderLlmsFullTxt(docs, { versionId }),
    };
  }

  if (!subPath.endsWith(".md")) {
    return null;
  }

  const versionData = docs.versionsById[versionId];
  if (versionData === undefined) {
    return {
      status: 404,
      contentType: "text/plain; charset=utf-8",
      body: `Unknown documentation version "${versionId}".\n`,
    };
  }

  const withoutExt = subPath.slice(0, -3);
  const slug = withoutExt === "index" ? "" : withoutExt;
  const page = versionData.pagesBySlug[slug];
  if (page === undefined) {
    return {
      status: 404,
      contentType: "text/plain; charset=utf-8",
      body: `Documentation Markdown page not found: ${pathname}\n`,
    };
  }

  return {
    status: 200,
    contentType: "text/markdown; charset=utf-8",
    body: page.rawMarkdown,
  };
}

function pageKeyForSlug(slug) {
  return slug === "" ? "index" : slug;
}

function slugForPageKey(pageKey) {
  return pageKey === "index" ? "" : pageKey;
}

/**
 * Resolves Vite virtual module IDs for `virtual:bitig-docs-*`.
 */
export function resolveDocsVirtualId(id) {
  if (id === VIRTUAL_MANIFEST_ID || id.startsWith(VIRTUAL_PAGE_PREFIX) || id.startsWith(VIRTUAL_VERSION_PREFIX)) {
    return `${RESOLVED_VIRTUAL_PREFIX}${id}`;
  }
  return null;
}

function renderManifestVirtualModule(docs) {
  const pageLoaderLines = [];
  const versionLoaderLines = [];

  for (const versionInfo of docs.versions) {
    const versionData = docs.versionsById[versionInfo.id];
    const entries = versionData.pages.map((page) => {
      const moduleId = `${VIRTUAL_PAGE_PREFIX}${versionInfo.id}/${pageKeyForSlug(page.slug)}`;
      return `    ${JSON.stringify(page.slug)}: () => import(${JSON.stringify(moduleId)}).then((m) => m.default)`;
    });
    pageLoaderLines.push(`  ${JSON.stringify(versionInfo.id)}: {\n${entries.join(",\n")}\n  }`);

    const versionModuleId = `${VIRTUAL_VERSION_PREFIX}${versionInfo.id}`;
    versionLoaderLines.push(
      `  ${JSON.stringify(versionInfo.id)}: () => import(${JSON.stringify(versionModuleId)}).then((m) => m.default)`,
    );
  }

  return [
    `export const DOCS_SECTIONS = ${JSON.stringify(docs.sections, null, 2)};`,
    `export const docsManifest = ${JSON.stringify(docs.manifest, null, 2)};`,
    `export const docsPageLoaders = {\n${pageLoaderLines.join(",\n")}\n};`,
    `export const docsVersionLoaders = {\n${versionLoaderLines.join(",\n")}\n};`,
    "export function normalizeDocsSlug(slug) {",
    '  if (!slug || slug === "index") return "";',
    '  return slug.replace(/^\\/+|\\/+$/g, "");',
    "}",
    "export async function loadDocsPage(versionId, slug) {",
    "  const versionLoaders = docsPageLoaders[versionId];",
    "  if (!versionLoaders) return null;",
    "  const loader = versionLoaders[normalizeDocsSlug(slug)];",
    "  return loader ? loader() : null;",
    "}",
    "export async function loadDocsVersion(versionId) {",
    "  const loader = docsVersionLoaders[versionId];",
    "  return loader ? loader() : null;",
    "}",
    "export default docsManifest;",
    "",
  ].join("\n");
}

function renderVersionVirtualModule(versionData) {
  const imports = [];
  const fields = [];
  versionData.pages.forEach((page, index) => {
    const ident = `page_${String(index)}`;
    const moduleId = `${VIRTUAL_PAGE_PREFIX}${versionData.info.id}/${pageKeyForSlug(page.slug)}`;
    imports.push(`import ${ident} from ${JSON.stringify(moduleId)};`);
    fields.push(`  ${JSON.stringify(page.slug)}: ${ident}`);
  });
  return [...imports, `export default {\n${fields.join(",\n")}\n};`, ""].join("\n");
}

/**
 * Generates ES module source code for a resolved `\0virtual:bitig-docs-*` virtual module ID.
 */
export function loadDocsVirtualModule(docs, resolvedId) {
  if (!resolvedId.startsWith(RESOLVED_VIRTUAL_PREFIX)) {
    return null;
  }
  const id = resolvedId.slice(RESOLVED_VIRTUAL_PREFIX.length);

  if (id === VIRTUAL_MANIFEST_ID) {
    return renderManifestVirtualModule(docs);
  }

  if (id.startsWith(VIRTUAL_PAGE_PREFIX)) {
    const rest = id.slice(VIRTUAL_PAGE_PREFIX.length);
    const slashIndex = rest.indexOf("/");
    if (slashIndex === -1) return null;
    const versionId = rest.slice(0, slashIndex);
    const pageKey = rest.slice(slashIndex + 1);
    const page = docs.versionsById[versionId]?.pagesBySlug[slugForPageKey(pageKey)];
    if (page === undefined) {
      throw new Error(`Unknown virtual docs page "${id}"`);
    }
    return `export default ${JSON.stringify(page, null, 2)};\n`;
  }

  if (id.startsWith(VIRTUAL_VERSION_PREFIX)) {
    const versionId = id.slice(VIRTUAL_VERSION_PREFIX.length);
    const versionData = docs.versionsById[versionId];
    if (versionData === undefined) {
      throw new Error(`Unknown virtual docs version "${id}"`);
    }
    return renderVersionVirtualModule(versionData);
  }

  return null;
}

function main(argv) {
  const unknownFlag = argv.find((arg) => arg !== "--check");
  if (unknownFlag !== undefined) {
    throw new Error(`usage: load-docs.mjs [--check] (unexpected argument ${JSON.stringify(unknownFlag)})`);
  }
  const docs = loadDocs();
  const pageCount = Object.values(docs.versionsById).reduce((sum, entry) => sum + entry.pages.length, 0);
  process.stdout.write(
    `docs: validated ${String(docs.versions.length)} version(s), ${String(pageCount)} page(s) (latest: ${docs.latest})\n`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`load-docs: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
