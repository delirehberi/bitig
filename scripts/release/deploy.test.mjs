import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  decideBumpLevel,
  formatBaseline,
  formatChanges,
  parseNumstat,
  planDeploy,
  readDeployCommit,
  runDeploy,
  writeDeployCommit,
} from "./deploy.mjs";
import { commitFile, createRepo, fixtureGit, removeRepo } from "./git-fixture.mjs";
import { isWorkingTreeClean } from "./git.mjs";
import { readRootVersion } from "./version.mjs";

const FULL_HASH = "0123456789abcdef0123456789abcdef01234567";

function commit(subject, body = "", hash = FULL_HASH) {
  return { hash, subject, body };
}

const roots = [];
after(() => {
  for (const root of roots) removeRepo(root);
});

function createVersionedRepo(version, { tag = true } = {}) {
  const root = createRepo();
  roots.push(root);
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "bitig", version }, null, 2)}\n`);
  fixtureGit(root, ["add", "package.json"]);
  fixtureGit(root, ["commit", "-q", "-m", "chore: add manifest"]);
  commitFile(root, "a.txt", "feat: initial feature");
  if (tag) {
    fixtureGit(root, ["tag", "-a", `v${version}`, "-m", `v${version}`]);
  }
  return root;
}

function repoPaths(root) {
  return {
    cwd: root,
    packagePath: join(root, "package.json"),
    deployPath: join(root, ".deploy"),
  };
}

describe("decideBumpLevel", () => {
  it("picks major when any commit has a bang or BREAKING CHANGE footer", () => {
    const bang = decideBumpLevel([commit("fix: small bug"), commit("feat(api)!: change payload"), commit("feat: new")]);
    assert.equal(bang.level, "major");
    assert.equal(bang.counts.breaking, 1);
    assert.equal(bang.counts.features, 1);
    assert.equal(bang.counts.fixes, 1);

    const footer = decideBumpLevel([commit("refactor: drop legacy", "Details\n\nBREAKING CHANGE: removed /v1")]);
    assert.equal(footer.level, "major");
    assert.equal(footer.counts.breaking, 1);

    const hyphenFooter = decideBumpLevel([commit("Drop old config", "BREAKING-CHANGE: removed old key")]);
    assert.equal(hyphenFooter.level, "major");
    assert.equal(hyphenFooter.counts.breaking, 1);
  });

  it("picks minor when there are features and no breaking changes", () => {
    const result = decideBumpLevel([commit("fix: bug"), commit("feat(web): add filter"), commit("docs: guide")]);
    assert.equal(result.level, "minor");
    assert.deepEqual(result.counts, { total: 3, breaking: 0, features: 1, fixes: 1, other: 1 });
  });

  it("picks patch for fixes, refactors, chores, docs and non-conventional commits", () => {
    const fixes = decideBumpLevel([commit("fix: bug"), commit("perf: faster query")]);
    assert.equal(fixes.level, "patch");
    assert.deepEqual(fixes.counts, { total: 2, breaking: 0, features: 0, fixes: 1, other: 1 });

    const internal = decideBumpLevel([commit("refactor: cleanup"), commit("Update readme")]);
    assert.equal(internal.level, "patch");
    assert.deepEqual(internal.counts, { total: 2, breaking: 0, features: 0, fixes: 0, other: 2 });
  });

  it("ignores release and deploy commits and falls back to patch when no new commits remain", () => {
    const result = decideBumpLevel([commit("chore(deploy): v0.2.1"), commit("chore(release): v0.2.0")]);
    assert.equal(result.level, "patch");
    assert.deepEqual(result.counts, { total: 0, breaking: 0, features: 0, fixes: 0, other: 0 });
    assert.match(result.reason, /no new commits/);
  });
});

describe("parseNumstat", () => {
  it("counts text changes and binary files without adding binary dashes", () => {
    const raw = "12\t3\tsrc/a.ts\n-\t-\tassets/logo.png\n5\t0\tsrc/b.ts\n";
    assert.deepEqual(parseNumstat(raw), { filesChanged: 3, insertions: 17, deletions: 3 });
  });

  it("returns zeroes for empty output", () => {
    assert.deepEqual(parseNumstat(""), { filesChanged: 0, insertions: 0, deletions: 0 });
  });
});

describe("readDeployCommit / writeDeployCommit", () => {
  it("returns null when .deploy does not exist and round-trips a valid hash", () => {
    const root = createRepo();
    roots.push(root);
    const deployPath = join(root, ".deploy");
    assert.equal(readDeployCommit(deployPath), null);

    writeDeployCommit(deployPath, FULL_HASH);
    assert.equal(readFileSync(deployPath, "utf8"), `${FULL_HASH}\n`);
    assert.equal(readDeployCommit(deployPath), FULL_HASH);
  });

  it("rejects empty or malformed .deploy contents", () => {
    const root = createRepo();
    roots.push(root);
    const deployPath = join(root, ".deploy");
    for (const bad of ["", "   \n", "not-a-hash\n", "12345\n"]) {
      writeFileSync(deployPath, bad);
      assert.throws(() => readDeployCommit(deployPath), /expected a Git commit hash/);
    }
  });
});

describe("planDeploy", () => {
  it("falls back to the previous release tag when .deploy does not exist yet", () => {
    const root = createVersionedRepo("0.2.0", { tag: true });
    commitFile(root, "b.txt", "feat(worker): add auto deploy versioning");
    commitFile(root, "c.txt", "fix(web): trim whitespace");

    const plan = planDeploy(repoPaths(root));

    assert.equal(plan.current, "0.2.0");
    assert.equal(plan.next, "0.3.0");
    assert.equal(plan.level, "minor");
    assert.equal(plan.baselineSource, "tag");
    assert.equal(plan.from, "v0.2.0");
    assert.equal(plan.counts.total, 2);
    assert.equal(plan.counts.features, 1);
    assert.equal(plan.counts.fixes, 1);
    assert.equal(plan.diffStat.filesChanged, 2);
    assert.match(formatBaseline(plan), /v0\.2\.0/);
    assert.match(formatChanges(plan), /2 commits/);
  });

  it("reads whole history when neither .deploy nor a release tag exists", () => {
    const root = createVersionedRepo("0.1.0", { tag: false });

    const plan = planDeploy(repoPaths(root));

    assert.equal(plan.baselineSource, "initial");
    assert.equal(plan.from, null);
    assert.equal(plan.level, "minor");
    assert.equal(plan.next, "0.2.0");
    assert.ok(plan.diffStat.filesChanged >= 2);
  });

  it("refuses a dirty working tree", () => {
    const root = createVersionedRepo("0.2.0");
    writeFileSync(join(root, "a.txt"), "dirty\n");

    assert.throws(() => planDeploy(repoPaths(root)), /uncommitted changes/);
  });

  it("refuses when .deploy references an unknown commit hash", () => {
    const root = createVersionedRepo("0.2.0");
    writeDeployCommit(join(root, ".deploy"), FULL_HASH);

    assert.throws(() => planDeploy(repoPaths(root)), /references unknown commit/);
  });

  it("supports overriding the bump level and rejects invalid levels", () => {
    const root = createVersionedRepo("0.2.0");
    commitFile(root, "b.txt", "fix: small fix");

    const plan = planDeploy({ ...repoPaths(root), levelOverride: "major" });
    assert.equal(plan.level, "major");
    assert.equal(plan.detectedLevel, "patch");
    assert.equal(plan.levelOverridden, true);
    assert.equal(plan.next, "1.0.0");

    assert.throws(() => planDeploy({ ...repoPaths(root), levelOverride: "giant" }), /level must be one of/);
  });
});

describe("runDeploy", () => {
  it("does not write files, commit, or run deploy steps on dryRun", () => {
    const root = createVersionedRepo("0.2.0");
    commitFile(root, "b.txt", "fix: small fix");
    const headBefore = fixtureGit(root, ["rev-parse", "HEAD"]);
    let stepsCalled = false;

    const result = runDeploy({
      ...repoPaths(root),
      dryRun: true,
      runSteps: () => {
        stepsCalled = true;
      },
    });

    assert.equal(result.dryRun, true);
    assert.equal(result.commit, null);
    assert.equal(result.plan.next, "0.2.1");
    assert.equal(stepsCalled, false);
    assert.equal(existsSync(join(root, ".deploy")), false);
    assert.equal(readRootVersion(join(root, "package.json")), "0.2.0");
    assert.equal(fixtureGit(root, ["rev-parse", "HEAD"]), headBefore);
  });

  it("commits package.json and .deploy before running deploy steps so builds see a clean tree and new version", () => {
    const root = createVersionedRepo("0.2.0");
    commitFile(root, "b.txt", "feat: add dashboard view");
    const deployedSourceHead = fixtureGit(root, ["rev-parse", "HEAD"]);
    let observedClean = false;
    let observedVersion = null;
    let observedDeployHash = null;

    const result = runDeploy({
      ...repoPaths(root),
      runSteps: () => {
        observedClean = isWorkingTreeClean(root);
        observedVersion = readRootVersion(join(root, "package.json"));
        observedDeployHash = readDeployCommit(join(root, ".deploy"));
      },
    });

    assert.equal(observedClean, true);
    assert.equal(observedVersion, "0.3.0");
    assert.equal(observedDeployHash, deployedSourceHead);
    assert.equal(result.commit, fixtureGit(root, ["rev-parse", "HEAD"]));
    assert.equal(fixtureGit(root, ["log", "-1", "--format=%s"]), "chore(deploy): v0.3.0");
    assert.equal(
      fixtureGit(root, ["show", "--name-only", "--format=", "HEAD"]),
      ".deploy\nCHANGELOG.public.md\npackage.json",
    );
    const publicChangelog = readFileSync(join(root, "CHANGELOG.public.md"), "utf8");
    assert.match(publicChangelog, /## \[0\.3\.0]/);
    assert.match(publicChangelog, /### Features/);
    assert.match(publicChangelog, /add dashboard view/);
    assert.equal(isWorkingTreeClean(root), true);
  });

  it("tracks sequential deploys across minor, patch, major and no-op redeploy", () => {
    const root = createVersionedRepo("0.2.0");
    const noop = () => {
      // Simulated successful deploy.
    };

    // Deploy 1: feat since v0.2.0 tag -> minor (0.2.0 -> 0.3.0)
    commitFile(root, "b.txt", "feat: first feature");
    const first = runDeploy({ ...repoPaths(root), runSteps: noop });
    assert.equal(first.plan.level, "minor");
    assert.equal(first.plan.next, "0.3.0");
    assert.equal(first.plan.baselineSource, "tag");

    // Deploy 2: fix since .deploy -> patch (0.3.0 -> 0.3.1)
    commitFile(root, "c.txt", "fix: handle null case");
    const second = runDeploy({ ...repoPaths(root), runSteps: noop });
    assert.equal(second.plan.level, "patch");
    assert.equal(second.plan.next, "0.3.1");
    assert.equal(second.plan.baselineSource, "deploy-file");
    assert.equal(second.plan.counts.total, 1);

    // Deploy 3: breaking change since .deploy -> major (0.3.1 -> 1.0.0)
    commitFile(root, "d.txt", "feat(api)!: remove deprecated field");
    const third = runDeploy({ ...repoPaths(root), runSteps: noop });
    assert.equal(third.plan.level, "major");
    assert.equal(third.plan.next, "1.0.0");
    assert.equal(third.plan.baselineSource, "deploy-file");
    assert.equal(third.plan.counts.breaking, 1);

    // Deploy 4: redeploy with no new commits -> patch (1.0.0 -> 1.0.1)
    const fourth = runDeploy({ ...repoPaths(root), runSteps: noop });
    assert.equal(fourth.plan.level, "patch");
    assert.equal(fourth.plan.next, "1.0.1");
    assert.equal(fourth.plan.counts.total, 0);
    assert.equal(readRootVersion(join(root, "package.json")), "1.0.1");
  });

  it("rolls back the deploy commit and removes newly created .deploy when a deploy step fails", () => {
    const root = createVersionedRepo("0.2.0");
    commitFile(root, "b.txt", "feat: new endpoint");
    writeFileSync(join(root, "untracked.tmp"), "keep me\n");
    const headBefore = fixtureGit(root, ["rev-parse", "HEAD"]);
    const pkgBefore = readFileSync(join(root, "package.json"), "utf8");

    assert.throws(
      () =>
        runDeploy({
          ...repoPaths(root),
          runSteps: () => {
            throw new Error("wrangler deploy failed");
          },
        }),
      /rolled back local deploy commit/,
    );

    assert.equal(fixtureGit(root, ["rev-parse", "HEAD"]), headBefore);
    assert.equal(readFileSync(join(root, "package.json"), "utf8"), pkgBefore);
    assert.equal(existsSync(join(root, ".deploy")), false);
    assert.equal(existsSync(join(root, "CHANGELOG.public.md")), false);
    assert.equal(readFileSync(join(root, "untracked.tmp"), "utf8"), "keep me\n");
    assert.equal(isWorkingTreeClean(root), true);
  });

  it("rolls back .deploy to its previous commit hash when a subsequent deploy fails", () => {
    const root = createVersionedRepo("0.2.0");
    commitFile(root, "b.txt", "fix: first deploy");
    runDeploy({
      ...repoPaths(root),
      runSteps: () => {
        // First deploy succeeds.
      },
    });
    const deployBefore = readFileSync(join(root, ".deploy"), "utf8");
    commitFile(root, "c.txt", "feat: second deploy");
    const headBefore = fixtureGit(root, ["rev-parse", "HEAD"]);

    assert.throws(
      () =>
        runDeploy({
          ...repoPaths(root),
          runSteps: () => {
            throw new Error("network timeout");
          },
        }),
      /rolled back local deploy commit/,
    );

    assert.equal(fixtureGit(root, ["rev-parse", "HEAD"]), headBefore);
    assert.equal(readRootVersion(join(root, "package.json")), "0.2.1");
    assert.equal(readFileSync(join(root, ".deploy"), "utf8"), deployBefore);
    assert.equal(isWorkingTreeClean(root), true);
  });
});
