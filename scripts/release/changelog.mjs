// Generates the CHANGELOG.md section for one release from the Git history since the previous
// vX.Y.Z tag. Commits follow Conventional Commits; anything else is listed under "Other changes".
//
// Usage: node scripts/release/changelog.mjs --version X.Y.Z [--to <ref>] [--file <path>] [--print]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { git } from "./git.mjs";
import { SEMVER_CORE_PATTERN } from "./version.mjs";

const TAG_GLOB = "v[0-9]*.[0-9]*.[0-9]*";
const RECORD_SEPARATOR = "\x1e";
const FIELD_SEPARATOR = "\x1f";
const SHORT_HASH_LENGTH = 7;
const DEFAULT_TARGET = "HEAD";
const DEFAULT_CHANGELOG_PATH = "CHANGELOG.md";
const CHANGELOG_TITLE = "# Changelog";
const CHANGELOG_INTRO =
  "All notable changes to this project are documented in this file. Each section is generated from Git history between release tags.";
const VERSION_HEADING_PREFIX = "## [";
const NO_CHANGES_LINE = "No notable changes.";
const RELEASE_COMMIT_PATTERN = /^chore\((?:release|deploy)\): v/;
const CONVENTIONAL_PATTERN = /^(?<type>[a-z]+)(?:\((?<scope>[^()\r\n]+)\))?(?<bang>!)?: (?<description>\S.*)$/;
const BREAKING_FOOTER_PATTERN = /^BREAKING[ -]CHANGE: /m;
const NO_TAG_MESSAGE = "No names found";

// Output order and headings. "breaking" collects any commit marked with "!" or a BREAKING CHANGE footer.
const SECTIONS = [
  { key: "breaking", title: "Breaking changes" },
  { key: "feat", title: "Features" },
  { key: "fix", title: "Bug fixes" },
  { key: "perf", title: "Performance" },
  { key: "refactor", title: "Refactoring" },
  { key: "docs", title: "Documentation" },
  { key: "test", title: "Tests" },
  { key: "build", title: "Build" },
  { key: "ci", title: "CI" },
  { key: "chore", title: "Chores" },
  { key: "other", title: "Other changes" },
];
const KNOWN_TYPES = new Set(SECTIONS.map((section) => section.key));

// Returns the nearest version tag reachable from `ref`, skipping a tag that sits on `ref` itself so a
// section regenerated after its tag was created still covers the right range. Null means no earlier tag.
export function findPreviousTag(cwd, ref) {
  const target = git(cwd, ["rev-parse", "--verify", `${ref}^{commit}`]);
  const tag = describeTag(cwd, ref);
  if (tag !== null && git(cwd, ["rev-parse", "--verify", `${tag}^{commit}`]) !== target) {
    return tag;
  }
  const parent = parentOf(cwd, target);
  return parent === null ? null : describeTag(cwd, parent);
}

function describeTag(cwd, ref) {
  try {
    return git(cwd, ["describe", "--tags", "--abbrev=0", "--match", TAG_GLOB, ref]);
  } catch (error) {
    if (error instanceof Error && "stderr" in error && String(error.stderr).includes(NO_TAG_MESSAGE)) {
      return null;
    }
    throw new Error(`describing the nearest release tag from ${ref}: ${String(error)}`, { cause: error });
  }
}

// `rev-list --parents` prints "<commit> <parent>..." and only "<commit>" for a root commit.
function parentOf(cwd, commit) {
  const [, parent = null] = git(cwd, ["rev-list", "--parents", "-n", "1", commit]).split(" ");
  return parent;
}

// Reads the commits in `from..to` (or everything up to `to` when there is no earlier tag), newest first.
export function readCommits(cwd, { from, to }) {
  const range = from === null ? to : `${from}..${to}`;
  const raw = git(cwd, [
    "log",
    "--no-merges",
    `--format=%H${FIELD_SEPARATOR}%s${FIELD_SEPARATOR}%b${RECORD_SEPARATOR}`,
    range,
  ]);
  return parseLog(raw);
}

export function parseLog(raw) {
  return raw
    .split(RECORD_SEPARATOR)
    .map((record) => record.replace(/^\n+/, ""))
    .filter((record) => record.length > 0)
    .map((record) => {
      const [hash = "", subject = "", body = ""] = record.split(FIELD_SEPARATOR);
      return { hash, subject, body };
    });
}

// Maps one commit to a changelog entry, or null when it is a release/deploy bookkeeping commit.
export function classifyCommit({ hash, subject, body }) {
  if (RELEASE_COMMIT_PATTERN.test(subject)) return null;
  const shortHash = hash.slice(0, SHORT_HASH_LENGTH);
  const hasBreakingFooter = BREAKING_FOOTER_PATTERN.test(body);
  const match = CONVENTIONAL_PATTERN.exec(subject);
  if (match?.groups === undefined) {
    return { section: hasBreakingFooter ? "breaking" : "other", scope: null, description: subject, shortHash };
  }
  const { type = "", scope, bang, description = subject } = match.groups;
  const breaking = bang === "!" || hasBreakingFooter;
  const section = breaking ? "breaking" : KNOWN_TYPES.has(type) ? type : "other";
  return { section, scope: scope ?? null, description, shortHash };
}

export function groupCommits(commits) {
  const groups = new Map(SECTIONS.map((section) => [section.key, []]));
  for (const commit of commits) {
    const entry = classifyCommit(commit);
    if (entry === null) continue;
    groups.get(entry.section)?.push(entry);
  }
  return SECTIONS.map((section) => ({ title: section.title, entries: groups.get(section.key) ?? [] })).filter(
    (section) => section.entries.length > 0,
  );
}

function renderEntry({ scope, description, shortHash }) {
  const prefix = scope === null ? "" : `**${scope}:** `;
  return `- ${prefix}${description} (\`${shortHash}\`)`;
}

export function renderSection({ version, date, groups }) {
  const lines = [`${VERSION_HEADING_PREFIX}${version}] - ${date}`, ""];
  if (groups.length === 0) {
    lines.push(NO_CHANGES_LINE, "");
  }
  for (const group of groups) {
    lines.push(`### ${group.title}`, "");
    for (const entry of group.entries) {
      lines.push(renderEntry(entry));
    }
    lines.push("");
  }
  // The trailing newline after the blank line leaves one empty line before the next section.
  return `${lines.join("\n")}\n`;
}

// Inserts the section, or replaces the existing section for the same version, keeping newest first.
// Optional title/intro apply when creating a new file from an empty document (public deploy changelog).
export function upsertSection(markdown, version, section, { title = CHANGELOG_TITLE, intro = CHANGELOG_INTRO } = {}) {
  const existing = markdown ?? "";
  const block = section.trimEnd().split("\n");
  if (existing.trim() === "") {
    return `${title}\n\n${intro}\n\n${block.join("\n")}\n`;
  }
  const lines = existing.split("\n");
  const heading = `${VERSION_HEADING_PREFIX}${version}] - `;
  const start = lines.findIndex((line) => line.startsWith(heading));
  const sectionLines = [...block, ""];
  if (start !== -1) {
    const next = lines.findIndex((line, index) => index > start && line.startsWith(VERSION_HEADING_PREFIX));
    const end = next === -1 ? lines.length : next;
    return [...lines.slice(0, start), ...sectionLines, ...lines.slice(end)].join("\n");
  }
  const insertAt = lines.findIndex((line) => line.startsWith(VERSION_HEADING_PREFIX));
  if (insertAt === -1) {
    return `${existing.replace(/\n*$/, "\n\n")}${block.join("\n")}\n`;
  }
  return [...lines.slice(0, insertAt), ...sectionLines, ...lines.slice(insertAt)].join("\n");
}

function commitDate(cwd, ref) {
  return git(cwd, ["log", "-1", "--format=%cs", ref]);
}

export function generateChangelog({ cwd, version, to = DEFAULT_TARGET }) {
  if (!SEMVER_CORE_PATTERN.test(version)) {
    throw new Error(`version must be MAJOR.MINOR.PATCH, got ${JSON.stringify(version)}`);
  }
  const from = findPreviousTag(cwd, to);
  const commits = readCommits(cwd, { from, to });
  const section = renderSection({ version, date: commitDate(cwd, to), groups: groupCommits(commits) });
  return { from, section };
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      version: { type: "string" },
      to: { type: "string", default: DEFAULT_TARGET },
      file: { type: "string", default: DEFAULT_CHANGELOG_PATH },
      print: { type: "boolean", default: false },
    },
  });
  if (values.version === undefined) {
    throw new Error("missing --version X.Y.Z");
  }
  const cwd = process.cwd();
  const { section } = generateChangelog({ cwd, version: values.version, to: values.to });
  if (values.print) {
    process.stdout.write(section);
    return;
  }
  const existing = existsSync(values.file) ? readFileSync(values.file, "utf8") : null;
  writeFileSync(values.file, upsertSection(existing, values.version, section));
  process.stdout.write(`changelog: wrote ${values.version} to ${values.file}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`changelog: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
