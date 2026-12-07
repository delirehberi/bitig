// Cuts a release. Nothing is written until every check passes. Then it:
//   1. bumps the root package.json version by one SemVer step,
//   2. writes the new CHANGELOG.md section from the Git history since the previous release tag,
//   3. commits both files as "chore(release): vX.Y.Z", and
//   4. creates the annotated tag vX.Y.Z.
// Nothing is pushed. A release refuses a dirty tree and an existing tag.
//
// Usage: node scripts/release/release.mjs <major|minor|patch> [--dry-run]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { BUMP_LEVELS, nextVersion, writeVersion } from "./bump.mjs";
import { generateChangelog, upsertSection } from "./changelog.mjs";
import { git, isWorkingTreeClean } from "./git.mjs";
import { ROOT_PACKAGE_PATH, readRootVersion } from "./version.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CHANGELOG_FILE = "CHANGELOG.md";
const TAG_PREFIX = "v";
const RELEASE_COMMIT_PREFIX = "chore(release): ";

// Computes everything a release will write, without writing anything.
export function planRelease({
  level,
  cwd = REPO_ROOT,
  packagePath = ROOT_PACKAGE_PATH,
  changelogPath = join(cwd, CHANGELOG_FILE),
}) {
  if (!isWorkingTreeClean(cwd)) {
    throw new Error("working tree has uncommitted changes; commit or stash them before releasing");
  }
  const current = readRootVersion(packagePath);
  const next = nextVersion(current, level);
  const tag = `${TAG_PREFIX}${next}`;
  if (git(cwd, ["tag", "--list", tag]) !== "") {
    throw new Error(`tag ${tag} already exists; choose a different level or delete the tag first`);
  }
  const { from, section } = generateChangelog({ cwd, version: next });
  const existing = existsSync(changelogPath) ? readFileSync(changelogPath, "utf8") : null;
  return { current, next, tag, from, section, changelog: upsertSection(existing, next, section) };
}

// Writes the planned files, commits them and tags the commit. Each step names what it was doing on failure.
export function applyRelease(
  plan,
  { cwd = REPO_ROOT, packagePath = ROOT_PACKAGE_PATH, changelogPath = join(cwd, CHANGELOG_FILE) },
) {
  try {
    writeVersion(packagePath, plan.next);
    writeFileSync(changelogPath, plan.changelog);
  } catch (error) {
    throw new Error(`writing release files for ${plan.tag}: ${String(error)}`, { cause: error });
  }
  const releaseFiles = [packagePath, changelogPath];
  const stopped = `release ${plan.tag} stopped after files were written; revert with: git checkout -- ${releaseFiles.join(" ")}`;
  try {
    git(cwd, ["add", "--", ...releaseFiles]);
    git(cwd, ["commit", "-q", "-m", `${RELEASE_COMMIT_PREFIX}${plan.tag}`]);
  } catch (error) {
    throw new Error(`committing ${plan.tag}: ${String(error)}. ${stopped}`, { cause: error });
  }
  try {
    git(cwd, ["tag", "-a", plan.tag, "-m", plan.tag]);
  } catch (error) {
    throw new Error(
      `tagging ${plan.tag}: ${String(error)}. The release commit exists; create the tag with: git tag -a ${plan.tag} -m ${plan.tag}`,
      {
        cause: error,
      },
    );
  }
  return git(cwd, ["rev-parse", "HEAD"]);
}

function describePlan(plan) {
  const since = plan.from ?? "the start of the repository";
  return `${plan.current} -> ${plan.next} (${plan.tag}), changes since ${since}`;
}

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { "dry-run": { type: "boolean", default: false } },
  });
  const [level] = positionals;
  if (level === undefined || !BUMP_LEVELS.includes(level)) {
    throw new Error(`usage: release.mjs <${BUMP_LEVELS.join("|")}> [--dry-run]`);
  }
  const plan = planRelease({ level });
  if (values["dry-run"]) {
    process.stdout.write(`dry run: ${describePlan(plan)}\n\n${plan.section}`);
    return;
  }
  const commit = applyRelease(plan, {});
  process.stdout.write(`released ${plan.tag} as ${commit}; nothing was pushed\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`release: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
