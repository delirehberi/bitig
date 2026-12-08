// Freezes docs/site/current/ into docs/site/archive/<prevMajor>/ and advances
// docs/site/versions.json to the next major version when cutting a major release.
//
// Usage: node scripts/docs/snapshot.mjs [--next v<major>] [--dry-run]
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ROOT_PACKAGE_PATH, SEMVER_CORE_PATTERN, readRootVersion } from "../release/version.mjs";
import { DEFAULT_SITE_DIR, REPO_ROOT, loadDocs, loadVersionsConfig } from "./load-docs.mjs";

const VERSION_ID_PATTERN = /^v(0|[1-9]\d*)$/;
const JSON_INDENT = 2;

function parseMajorNumber(versionId, label) {
  const match = VERSION_ID_PATTERN.exec(versionId);
  if (match === null) {
    throw new Error(`${label} must match v<major> (e.g. "v1"), got ${JSON.stringify(versionId)}`);
  }
  return Number(match[1]);
}

function resolveTargetVersion({ currentLatest, currentMajor, nextVersion, packagePath }) {
  if (nextVersion !== undefined) {
    const nextMajor = parseMajorNumber(nextVersion, "next version");
    if (nextMajor <= currentMajor) {
      throw new Error(`next version "${nextVersion}" must have a higher major than current latest "${currentLatest}"`);
    }
    return { targetVersion: nextVersion, matchesPackageCheck: false };
  }

  const rootVersion = readRootVersion(packagePath);
  const semverMatch = SEMVER_CORE_PATTERN.exec(rootVersion);
  const packageMajor = Number(semverMatch[1]);
  const packageVersionId = `v${String(packageMajor)}`;

  if (packageMajor <= currentMajor) {
    throw new Error(
      `versions.json latest "${currentLatest}" already matches package.json "${rootVersion}"; bump package.json major first (make bump-major) or pass --next v${String(currentMajor + 1)}`,
    );
  }

  return { targetVersion: packageVersionId, matchesPackageCheck: true };
}

/**
 * Snapshots `docs/site/current/` into `docs/site/archive/<previousLatest>/` and advances `versions.json`.
 */
export function snapshotDocs({
  siteDir = DEFAULT_SITE_DIR,
  packagePath = ROOT_PACKAGE_PATH,
  repoRoot = REPO_ROOT,
  nextVersion,
  dryRun = false,
} = {}) {
  const currentConfig = loadVersionsConfig({ siteDir, packagePath, checkPackageMajor: false });
  const archivedVersion = currentConfig.latest;
  const currentMajor = parseMajorNumber(archivedVersion, "current latest version");

  const { targetVersion, matchesPackageCheck } = resolveTargetVersion({
    currentLatest: archivedVersion,
    currentMajor,
    nextVersion,
    packagePath,
  });

  if (currentConfig.versions.some((entry) => entry.id === targetVersion)) {
    throw new Error(`version "${targetVersion}" already exists in versions.json`);
  }

  const currentDir = join(siteDir, "current");
  const archiveParentDir = join(siteDir, "archive");
  const archiveDir = join(archiveParentDir, archivedVersion);

  if (existsSync(archiveDir)) {
    throw new Error(`archive directory already exists: ${archiveDir}`);
  }

  // Validate existing docs before freezing them into an immutable archive directory.
  loadDocs({ siteDir, packagePath, repoRoot, checkPackageMajor: false });

  const archivedEntries = currentConfig.versions.map((entry) =>
    entry.id === archivedVersion
      ? {
          id: entry.id,
          label: entry.label,
          status: "archived",
          dir: `archive/${entry.id}`,
        }
      : {
          id: entry.id,
          label: entry.label,
          status: entry.status,
          dir: entry.dir,
        },
  );

  const nextVersionsConfig = {
    latest: targetVersion,
    versions: [
      {
        id: targetVersion,
        label: `${targetVersion}.x`,
        status: "latest",
        dir: "current",
      },
      ...archivedEntries,
    ],
  };

  if (dryRun) {
    return {
      archivedVersion,
      latestVersion: targetVersion,
      archiveDir,
      versionsConfig: nextVersionsConfig,
      dryRun: true,
    };
  }

  mkdirSync(archiveParentDir, { recursive: true });
  cpSync(currentDir, archiveDir, { recursive: true, errorOnExist: true, force: false });

  const versionsPath = join(siteDir, "versions.json");
  writeFileSync(versionsPath, `${JSON.stringify(nextVersionsConfig, null, JSON_INDENT)}\n`, "utf8");

  let checkPackageMajor = matchesPackageCheck;
  if (!checkPackageMajor && existsSync(packagePath)) {
    const rootMajor = SEMVER_CORE_PATTERN.exec(readRootVersion(packagePath))?.[1];
    checkPackageMajor = `v${rootMajor}` === targetVersion;
  }
  loadDocs({ siteDir, packagePath, repoRoot, checkPackageMajor });

  return {
    archivedVersion,
    latestVersion: targetVersion,
    archiveDir,
    versionsConfig: nextVersionsConfig,
    dryRun: false,
  };
}

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      next: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });

  if (positionals.length > 1 || (positionals.length === 1 && values.next !== undefined)) {
    throw new Error("usage: snapshot.mjs [--next v<major>] [--dry-run]");
  }

  const nextVersion = values.next ?? positionals[0];
  const result = snapshotDocs({
    ...(nextVersion !== undefined ? { nextVersion } : {}),
    dryRun: values["dry-run"],
  });

  const prefix = result.dryRun ? "dry run: would snapshot" : "snapshotted";
  process.stdout.write(
    `docs-snapshot: ${prefix} ${result.archivedVersion} -> docs/site/archive/${result.archivedVersion} and advance latest to ${result.latestVersion}\n`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`docs-snapshot: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
