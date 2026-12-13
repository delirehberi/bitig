// Builds the user-facing deploy changelog (Features + Deprecated) served at GET /changelog.
// Each `make deploy` upserts one section for the new version from commits since the deploy baseline.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { upsertSection } from "./changelog.mjs";
import { git } from "./git.mjs";
import { SEMVER_CORE_PATTERN } from "./version.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const PUBLIC_CHANGELOG_FILE = "CHANGELOG.public.md";
export const PUBLIC_CHANGELOG_TITLE = "# Bitig changelog";
export const PUBLIC_CHANGELOG_INTRO =
  "User-facing changes per deployed version. Features and deprecations only; generated on each deploy from Git history since the previous deploy.";
const VERSION_HEADING_PREFIX = "## [";
const NO_USER_FACING_CHANGES = "No notable user-facing changes.";
const SHORT_HASH_LENGTH = 7;
const RELEASE_COMMIT_PATTERN = /^chore\((?:release|deploy)\): v/;
const CONVENTIONAL_PATTERN = /^(?<type>[a-z]+)(?:\((?<scope>[^()\r\n]+)\))?(?<bang>!)?: (?<description>\S.*)$/;
const DEPRECATED_FOOTER_PATTERN = /^DEPRECATED: /m;
const DEPRECATE_TYPES = new Set(["deprecate", "deprecated"]);
const PUBLIC_SECTIONS = [
  { key: "feat", title: "Features" },
  { key: "deprecated", title: "Deprecated" },
];

export function publicChangelogPath(cwd = REPO_ROOT) {
  return join(cwd, PUBLIC_CHANGELOG_FILE);
}

export function emptyPublicChangelog() {
  return `${PUBLIC_CHANGELOG_TITLE}\n\n${PUBLIC_CHANGELOG_INTRO}\n`;
}

// Maps one commit to a public changelog entry, or null when it is not user-facing.
export function classifyPublicCommit({ hash, subject, body }) {
  if (RELEASE_COMMIT_PATTERN.test(subject)) return null;
  const shortHash = hash.slice(0, SHORT_HASH_LENGTH);
  const hasDeprecatedFooter = DEPRECATED_FOOTER_PATTERN.test(body);
  const match = CONVENTIONAL_PATTERN.exec(subject);
  if (match?.groups === undefined) {
    if (!hasDeprecatedFooter) return null;
    return { section: "deprecated", scope: null, description: subject, shortHash };
  }
  const { type = "", scope, description = subject } = match.groups;
  if (DEPRECATE_TYPES.has(type) || hasDeprecatedFooter) {
    return { section: "deprecated", scope: scope ?? null, description, shortHash };
  }
  if (type === "feat") {
    return { section: "feat", scope: scope ?? null, description, shortHash };
  }
  return null;
}

export function groupPublicCommits(commits) {
  const groups = new Map(PUBLIC_SECTIONS.map((section) => [section.key, []]));
  for (const commit of commits) {
    const entry = classifyPublicCommit(commit);
    if (entry === null) continue;
    groups.get(entry.section)?.push(entry);
  }
  return PUBLIC_SECTIONS.map((section) => ({
    title: section.title,
    entries: groups.get(section.key) ?? [],
  })).filter((section) => section.entries.length > 0);
}

function renderEntry({ scope, description, shortHash }) {
  const prefix = scope === null ? "" : `**${scope}:** `;
  return `- ${prefix}${description} (\`${shortHash}\`)`;
}

function renderPublicSection({ version, date, groups }) {
  const lines = [`${VERSION_HEADING_PREFIX}${version}] - ${date}`, ""];
  if (groups.length === 0) {
    lines.push(NO_USER_FACING_CHANGES, "");
  }
  for (const group of groups) {
    lines.push(`### ${group.title}`, "");
    for (const entry of group.entries) {
      lines.push(renderEntry(entry));
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

export function generatePublicDeploySection({ version, date, commits }) {
  if (!SEMVER_CORE_PATTERN.test(version)) {
    throw new Error(`version must be MAJOR.MINOR.PATCH, got ${JSON.stringify(version)}`);
  }
  return renderPublicSection({ version, date, groups: groupPublicCommits(commits) });
}

function commitDate(cwd, ref) {
  return git(cwd, ["log", "-1", "--format=%cs", ref]);
}

// Writes (or creates) CHANGELOG.public.md with the section for this deploy version, newest first.
export function writePublicDeployChangelog({
  cwd = REPO_ROOT,
  changelogPath = publicChangelogPath(cwd),
  version,
  to,
  commits,
}) {
  const date = commitDate(cwd, to);
  const section = generatePublicDeploySection({ version, date, commits });
  const existing = existsSync(changelogPath) ? readFileSync(changelogPath, "utf8") : null;
  const next = upsertSection(existing, version, section, {
    title: PUBLIC_CHANGELOG_TITLE,
    intro: PUBLIC_CHANGELOG_INTRO,
  });
  writeFileSync(changelogPath, next);
  return { path: changelogPath, section, changelog: next };
}
