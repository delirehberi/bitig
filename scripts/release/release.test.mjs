import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { applyRelease, planRelease } from "./release.mjs";
import { commitFile, createRepo, fixtureGit, removeRepo } from "./git-fixture.mjs";

const roots = [];
after(() => {
  for (const root of roots) removeRepo(root);
});

// A repository with a committed package.json at `version`, and a first release tagged v<version>.
function releasedRepo(version) {
  const root = createRepo();
  roots.push(root);
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "bitig", version }, null, 2)}\n`);
  fixtureGit(root, ["add", "package.json"]);
  fixtureGit(root, ["commit", "-q", "-m", "chore: add manifest"]);
  commitFile(root, "a.txt", "feat: first feature");
  fixtureGit(root, ["tag", "-a", `v${version}`, "-m", `v${version}`]);
  return root;
}

function paths(root) {
  return { cwd: root, packagePath: join(root, "package.json"), changelogPath: join(root, "CHANGELOG.md") };
}

describe("planRelease", () => {
  it("computes the next version and tag, and changes nothing on disk", () => {
    const root = releasedRepo("0.1.0");
    commitFile(root, "b.txt", "fix: second fix");
    const before = fixtureGit(root, ["status", "--porcelain"]);

    const plan = planRelease({ level: "minor", ...paths(root) });

    assert.equal(plan.current, "0.1.0");
    assert.equal(plan.next, "0.2.0");
    assert.equal(plan.tag, "v0.2.0");
    assert.equal(plan.from, "v0.1.0");
    assert.ok(plan.section.includes("- second fix"));
    assert.ok(!plan.section.includes("first feature"));
    assert.ok(plan.changelog.includes("## [0.2.0]"));
    assert.equal(fixtureGit(root, ["status", "--porcelain"]), before);
    assert.equal(readFileSync(join(root, "package.json"), "utf8").includes('"0.1.0"'), true);
  });

  it("refuses a dirty tree", () => {
    const root = releasedRepo("0.1.0");
    writeFileSync(join(root, "a.txt"), "edited\n");
    fixtureGit(root, ["add", "a.txt"]);

    assert.throws(() => planRelease({ level: "patch", ...paths(root) }), /uncommitted changes/);
  });

  it("refuses when the tag for the next version already exists", () => {
    const root = releasedRepo("0.1.0");
    fixtureGit(root, ["tag", "-a", "v0.1.1", "-m", "v0.1.1"]);

    assert.throws(() => planRelease({ level: "patch", ...paths(root) }), /tag v0\.1\.1 already exists/);
  });

  it("rejects an unknown level", () => {
    const root = releasedRepo("0.1.0");

    assert.throws(() => planRelease({ level: "huge", ...paths(root) }), /level must be one of/);
  });
});

describe("applyRelease", () => {
  it("bumps, writes the changelog, commits only the release files and creates an annotated tag", () => {
    const root = releasedRepo("0.1.0");
    commitFile(root, "b.txt", "fix: second fix");
    const plan = planRelease({ level: "patch", ...paths(root) });

    const sha = applyRelease(plan, paths(root));

    assert.equal(sha, fixtureGit(root, ["rev-parse", "HEAD"]));
    assert.equal(fixtureGit(root, ["log", "-1", "--format=%s"]), "chore(release): v0.1.1");
    assert.equal(fixtureGit(root, ["show", "--name-only", "--format=", "HEAD"]), "CHANGELOG.md\npackage.json");
    assert.equal(fixtureGit(root, ["cat-file", "-t", "v0.1.1"]), "tag");
    assert.equal(fixtureGit(root, ["rev-parse", "v0.1.1^{commit}"]), sha);
    assert.equal(fixtureGit(root, ["status", "--porcelain", "--untracked-files=no"]), "");
    assert.ok(readFileSync(join(root, "package.json"), "utf8").includes('"version": "0.1.1"'));
    assert.ok(readFileSync(join(root, "CHANGELOG.md"), "utf8").includes("## [0.1.1]"));
  });

  it("covers only the commits after the previous release in the next release", () => {
    const root = releasedRepo("0.1.0");
    commitFile(root, "b.txt", "fix: second fix");
    applyRelease(planRelease({ level: "patch", ...paths(root) }), paths(root));
    commitFile(root, "c.txt", "feat: third feature");

    const plan = planRelease({ level: "minor", ...paths(root) });

    assert.equal(plan.from, "v0.1.1");
    assert.ok(plan.section.includes("- third feature"));
    assert.ok(!plan.section.includes("second fix"));
  });

  it("writes a changelog that lists every release, newest first", () => {
    const root = releasedRepo("0.1.0");
    commitFile(root, "b.txt", "fix: second fix");
    applyRelease(planRelease({ level: "patch", ...paths(root) }), paths(root));
    commitFile(root, "c.txt", "feat: third feature");
    applyRelease(planRelease({ level: "minor", ...paths(root) }), paths(root));

    const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    assert.ok(changelog.indexOf("## [0.2.0]") < changelog.indexOf("## [0.1.1]"));
    assert.equal(fixtureGit(root, ["tag", "--list", "v*"]), "v0.1.0\nv0.1.1\nv0.2.0");
  });
});
