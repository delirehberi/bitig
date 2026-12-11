// Automatically bumps the root package.json version on every deployment based on the commits
// since the commit hash recorded in .deploy (falling back to the nearest vX.Y.Z tag before the
// first tracked deploy).
//
// Decision rules (highest wins):
//   - major: any breaking change ("!" after type/scope or a BREAKING CHANGE / BREAKING-CHANGE footer)
//   - minor: any feature commit ("feat:" or "feat(scope):")
//   - patch: fixes, performance, refactors, chores, other commits, or redeploying with no new commits
//
// Before deploying, package.json, .deploy and CHANGELOG.public.md are committed locally as
// "chore(deploy): vX.Y.Z" so the built web app and worker carry the new version and public
// changelog with a clean Git tree (dirty: false). Nothing is pushed. If any deploy step fails,
// the local deploy commit and file changes are rolled back.
//
// Usage: node scripts/release/deploy.mjs [--dry-run] [--level <major|minor|patch>] [--d1-database <name>]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { BUMP_LEVELS, nextVersion, writeVersion } from "./bump.mjs";
import { classifyCommit, findPreviousTag, readCommits } from "./changelog.mjs";
import { git, isWorkingTreeClean } from "./git.mjs";
import { publicChangelogPath, writePublicDeployChangelog } from "./public-changelog.mjs";
import { ROOT_PACKAGE_PATH, readRootVersion } from "./version.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DEPLOY_FILE = ".deploy";
const DEPLOY_COMMIT_PREFIX = "chore(deploy): ";
const DEFAULT_D1_DATABASE = "bitig-db";
const COMMIT_HASH_PATTERN = /^[0-9a-f]{7,64}$/i;
const SHORT_HASH_LENGTH = 7;

export function readDeployCommit(deployPath) {
  if (!existsSync(deployPath)) return null;
  const raw = readFileSync(deployPath, "utf8").trim();
  if (!COMMIT_HASH_PATTERN.test(raw)) {
    throw new Error(`${deployPath}: expected a Git commit hash, got ${JSON.stringify(raw)}`);
  }
  return raw;
}

export function writeDeployCommit(deployPath, commitHash) {
  if (!COMMIT_HASH_PATTERN.test(commitHash)) {
    throw new Error(`commit hash must be 7-64 hex characters, got ${JSON.stringify(commitHash)}`);
  }
  writeFileSync(deployPath, `${commitHash}\n`);
}

// Resolves the baseline ref to compare against HEAD: .deploy first, then the nearest vX.Y.Z tag,
// then null (whole history) for a repository with neither.
function resolveDeployBaseline({ cwd = REPO_ROOT, deployPath = join(cwd, DEPLOY_FILE), to = "HEAD" }) {
  const recorded = readDeployCommit(deployPath);
  if (recorded !== null) {
    try {
      const resolved = git(cwd, ["rev-parse", "--verify", `${recorded}^{commit}`]);
      return { from: resolved, source: "deploy-file" };
    } catch (error) {
      throw new Error(
        `${deployPath} references unknown commit ${recorded}; fetch full Git history or update ${deployPath}`,
        { cause: error },
      );
    }
  }
  const tag = findPreviousTag(cwd, to);
  if (tag !== null) {
    return { from: tag, source: "tag" };
  }
  return { from: null, source: "initial" };
}

export function parseNumstat(raw) {
  let filesChanged = 0;
  let insertions = 0;
  let deletions = 0;
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    const [added = "", removed = ""] = line.split("\t");
    filesChanged += 1;
    if (added !== "-" && removed !== "-") {
      insertions += Number.parseInt(added, 10) || 0;
      deletions += Number.parseInt(removed, 10) || 0;
    }
  }
  return { filesChanged, insertions, deletions };
}

function readDiffStat(cwd, { from, to = "HEAD" }) {
  if (from === null) {
    const emptyTree = execFileSync("git", ["hash-object", "-t", "tree", "--stdin"], {
      cwd,
      input: "",
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    return parseNumstat(git(cwd, ["diff", "--numstat", emptyTree, to]));
  }
  return parseNumstat(git(cwd, ["diff", "--numstat", `${from}..${to}`]));
}

function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

// Decides the SemVer bump level from commits since the last deploy. Release and deploy bookkeeping
// commits are skipped. Always returns a bump level so every deployment increases the version.
export function decideBumpLevel(commits) {
  const counts = { total: 0, breaking: 0, features: 0, fixes: 0, other: 0 };
  for (const commit of commits) {
    const entry = classifyCommit(commit);
    if (entry === null) continue;
    counts.total += 1;
    if (entry.section === "breaking") {
      counts.breaking += 1;
    } else if (entry.section === "feat") {
      counts.features += 1;
    } else if (entry.section === "fix") {
      counts.fixes += 1;
    } else {
      counts.other += 1;
    }
  }

  if (counts.breaking > 0) {
    return { level: "major", counts, reason: pluralize(counts.breaking, "breaking change") };
  }
  if (counts.features > 0) {
    return { level: "minor", counts, reason: pluralize(counts.features, "feature") };
  }
  if (counts.total === 0) {
    return { level: "patch", counts, reason: "no new commits since last deploy" };
  }
  if (counts.fixes > 0) {
    const extra = counts.other > 0 ? ` and ${pluralize(counts.other, "other change")}` : "";
    return { level: "patch", counts, reason: `${pluralize(counts.fixes, "fix", "fixes")}${extra}` };
  }
  return { level: "patch", counts, reason: pluralize(counts.other, "internal change") };
}

// Computes the version bump and change summary for the upcoming deployment without modifying files.
export function planDeploy({
  cwd = REPO_ROOT,
  packagePath = ROOT_PACKAGE_PATH,
  deployPath = join(cwd, DEPLOY_FILE),
  levelOverride = null,
} = {}) {
  if (!isWorkingTreeClean(cwd)) {
    throw new Error("working tree has uncommitted changes; commit or stash them before deploying");
  }
  if (levelOverride !== null && !BUMP_LEVELS.includes(levelOverride)) {
    throw new Error(`level must be one of ${BUMP_LEVELS.join(", ")}, got ${JSON.stringify(levelOverride)}`);
  }
  const head = git(cwd, ["rev-parse", "HEAD"]);
  const current = readRootVersion(packagePath);
  const { from, source: baselineSource } = resolveDeployBaseline({ cwd, deployPath, to: head });
  const commits = readCommits(cwd, { from, to: head });
  const decision = decideBumpLevel(commits);
  const level = levelOverride ?? decision.level;
  const next = nextVersion(current, level);
  const diffStat = readDiffStat(cwd, { from, to: head });
  return {
    current,
    next,
    level,
    detectedLevel: decision.level,
    levelOverridden: levelOverride !== null,
    head,
    from,
    baselineSource,
    counts: decision.counts,
    reason: levelOverride !== null ? `manual override (auto: ${decision.level}, ${decision.reason})` : decision.reason,
    diffStat,
  };
}

// Writes package.json, .deploy and CHANGELOG.public.md and creates a local deploy commit. Returns a
// rollback function that restores the repository to its exact pre-deploy state if deployment fails.
function commitDeployBump(
  plan,
  {
    cwd = REPO_ROOT,
    packagePath = ROOT_PACKAGE_PATH,
    deployPath = join(cwd, DEPLOY_FILE),
    changelogPath = publicChangelogPath(cwd),
  } = {},
) {
  const previousHead = git(cwd, ["rev-parse", "HEAD"]);
  const previousPackage = readFileSync(packagePath, "utf8");
  const hadDeployFile = existsSync(deployPath);
  const previousDeploy = hadDeployFile ? readFileSync(deployPath, "utf8") : null;
  const hadChangelog = existsSync(changelogPath);
  const previousChangelog = hadChangelog ? readFileSync(changelogPath, "utf8") : null;
  const commits = readCommits(cwd, { from: plan.from, to: plan.head });

  function restoreFiles() {
    writeFileSync(packagePath, previousPackage);
    if (hadDeployFile && previousDeploy !== null) {
      writeFileSync(deployPath, previousDeploy);
    } else {
      rmSync(deployPath, { force: true });
    }
    if (hadChangelog && previousChangelog !== null) {
      writeFileSync(changelogPath, previousChangelog);
    } else {
      rmSync(changelogPath, { force: true });
    }
  }

  function rollback() {
    git(cwd, ["reset", "--mixed", previousHead]);
    restoreFiles();
  }

  try {
    writeVersion(packagePath, plan.next);
    writeDeployCommit(deployPath, plan.head);
    writePublicDeployChangelog({
      cwd,
      changelogPath,
      version: plan.next,
      to: plan.head,
      commits,
    });
  } catch (error) {
    restoreFiles();
    throw new Error(`writing deploy files for v${plan.next}: ${String(error)}`, { cause: error });
  }

  const deployFiles = [packagePath, deployPath, changelogPath];
  try {
    git(cwd, ["add", "--", ...deployFiles]);
    git(cwd, ["commit", "-q", "-m", `${DEPLOY_COMMIT_PREFIX}v${plan.next}`]);
  } catch (error) {
    let cleanupError = null;
    try {
      rollback();
    } catch (err) {
      cleanupError = err;
    }
    const suffix = cleanupError === null ? "" : ` (rollback also failed: ${String(cleanupError)})`;
    throw new Error(`committing deploy v${plan.next}: ${String(error)}${suffix}`, { cause: error });
  }

  const commit = git(cwd, ["rev-parse", "HEAD"]);
  return { commit, rollback };
}

function defaultDeploySteps({ cwd = REPO_ROOT, d1Database = DEFAULT_D1_DATABASE } = {}) {
  const steps = [
    { label: "build web app", command: "pnpm", args: ["--filter", "@bitig/web", "run", "build"] },
    {
      label: "apply remote D1 migrations",
      command: "pnpm",
      args: ["--filter", "@bitig/worker", "exec", "wrangler", "d1", "migrations", "apply", d1Database, "--remote"],
    },
    { label: "deploy worker", command: "pnpm", args: ["--filter", "@bitig/worker", "run", "deploy"] },
  ];
  for (const step of steps) {
    process.stdout.write(`deploy: ${step.label}...\n`);
    execFileSync(step.command, step.args, { cwd, stdio: "inherit" });
  }
}

export function formatBaseline(plan) {
  if (plan.baselineSource === "deploy-file" && plan.from !== null) {
    return `${plan.from.slice(0, SHORT_HASH_LENGTH)} (${DEPLOY_FILE})`;
  }
  if (plan.baselineSource === "tag" && plan.from !== null) {
    return `${plan.from} (tag; ${DEPLOY_FILE} not found)`;
  }
  return `repository start (no ${DEPLOY_FILE} or release tag)`;
}

export function formatChanges(plan) {
  const { counts, diffStat } = plan;
  const commitSummary = `${pluralize(counts.total, "commit")} (${counts.breaking} breaking, ${counts.features} feat, ${counts.fixes} fix, ${counts.other} other)`;
  const diffSummary = `${pluralize(diffStat.filesChanged, "file")} changed, +${diffStat.insertions}/-${diffStat.deletions}`;
  return `${commitSummary}, ${diffSummary}`;
}

export function runDeploy({
  cwd = REPO_ROOT,
  packagePath = ROOT_PACKAGE_PATH,
  deployPath = join(cwd, DEPLOY_FILE),
  levelOverride = null,
  dryRun = false,
  d1Database = DEFAULT_D1_DATABASE,
  runSteps = (plan) => defaultDeploySteps({ cwd, d1Database, plan }),
} = {}) {
  const plan = planDeploy({ cwd, packagePath, deployPath, levelOverride });
  if (dryRun) {
    return { plan, dryRun: true, commit: null };
  }

  const applied = commitDeployBump(plan, { cwd, packagePath, deployPath });
  try {
    runSteps(plan);
  } catch (error) {
    let rollbackNote = "rolled back local deploy commit";
    try {
      applied.rollback();
    } catch (rollbackError) {
      rollbackNote = `failed to roll back local deploy commit (${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}); revert manually with: git reset --hard ${plan.head}`;
    }
    throw new Error(
      `deploy failed for v${plan.next} (${rollbackNote}): ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  return { plan, dryRun: false, commit: applied.commit };
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      "dry-run": { type: "boolean", default: false },
      level: { type: "string" },
      "d1-database": { type: "string", default: DEFAULT_D1_DATABASE },
    },
  });

  const levelOverride = values.level === undefined || values.level === "" ? null : values.level;
  const dryRun = values["dry-run"];
  const d1Database = values["d1-database"];

  if (dryRun) {
    const { plan } = runDeploy({ levelOverride, dryRun: true, d1Database });
    process.stdout.write(
      `dry run: ${plan.current} -> ${plan.next} (${plan.level}: ${plan.reason})\n` +
        `baseline: ${formatBaseline(plan)}\n` +
        `changes:  ${formatChanges(plan)}\n`,
    );
    return;
  }

  const { plan, commit } = runDeploy({
    levelOverride,
    dryRun: false,
    d1Database,
    runSteps: (currentPlan) => {
      process.stdout.write(
        `deploy: ${currentPlan.current} -> ${currentPlan.next} (${currentPlan.level}: ${currentPlan.reason})\n` +
          `deploy: baseline ${formatBaseline(currentPlan)}; ${formatChanges(currentPlan)}\n`,
      );
      defaultDeploySteps({ cwd: REPO_ROOT, d1Database });
    },
  });

  process.stdout.write(
    `deployed v${plan.next} as ${commit} (${DEPLOY_FILE} -> ${plan.head.slice(0, SHORT_HASH_LENGTH)}); nothing was pushed\n`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`deploy: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
