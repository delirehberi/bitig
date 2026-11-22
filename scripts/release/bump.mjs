// Bumps the root package.json version by one SemVer step, or prints the current version.
//
// Usage: node scripts/release/bump.mjs <major|minor|patch>
//        node scripts/release/bump.mjs current
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isWorkingTreeClean } from "./git.mjs";
import { ROOT_PACKAGE_PATH, SEMVER_CORE_PATTERN, readRootVersion } from "./version.mjs";

export const BUMP_LEVELS = ["major", "minor", "patch"];
export const CURRENT_COMMAND = "current";
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const JSON_INDENT = 2;

// Major resets minor and patch, minor resets patch. Anything other than a valid version is rejected.
export function nextVersion(current, level) {
  const match = SEMVER_CORE_PATTERN.exec(current);
  if (match === null) {
    throw new Error(`current version must be MAJOR.MINOR.PATCH, got ${JSON.stringify(current)}`);
  }
  const [major, minor, patch] = match.slice(1).map(Number);
  switch (level) {
    case "major":
      return `${major + 1}.0.0`;
    case "minor":
      return `${major}.${minor + 1}.0`;
    case "patch":
      return `${major}.${minor}.${patch + 1}`;
    default:
      throw new Error(`level must be one of ${BUMP_LEVELS.join(", ")}, got ${JSON.stringify(level)}`);
  }
}

// Writes the new version into the manifest and leaves every other field as it was.
export function writeVersion(packagePath, version) {
  const manifest = JSON.parse(readFileSync(packagePath, "utf8"));
  manifest.version = version;
  writeFileSync(packagePath, `${JSON.stringify(manifest, null, JSON_INDENT)}\n`);
}

// Refuses to bump a tree with uncommitted tracked changes, so a release commit only holds the bump.
export function bumpVersion({ level, cwd = REPO_ROOT, packagePath = ROOT_PACKAGE_PATH }) {
  if (!isWorkingTreeClean(cwd)) {
    throw new Error("working tree has uncommitted changes; commit or stash them before bumping the version");
  }
  const current = readRootVersion(packagePath);
  const next = nextVersion(current, level);
  writeVersion(packagePath, next);
  return { current, next };
}

function main(argv) {
  const [command] = argv;
  if (command === CURRENT_COMMAND) {
    process.stdout.write(`${readRootVersion()}\n`);
    return;
  }
  if (command === undefined || !BUMP_LEVELS.includes(command)) {
    throw new Error(`usage: bump.mjs <${BUMP_LEVELS.join("|")}|${CURRENT_COMMAND}>`);
  }
  const { current, next } = bumpVersion({ level: command });
  process.stdout.write(`version: ${current} -> ${next}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`bump: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
