import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { bumpVersion, nextVersion } from "./bump.mjs";
import { commitFile, createRepo, fixtureGit, removeRepo } from "./git-fixture.mjs";

describe("nextVersion", () => {
  it("increments the patch number and keeps major and minor", () => {
    assert.equal(nextVersion("1.2.3", "patch"), "1.2.4");
  });

  it("increments minor and resets patch", () => {
    assert.equal(nextVersion("1.2.3", "minor"), "1.3.0");
  });

  it("increments major and resets minor and patch", () => {
    assert.equal(nextVersion("1.2.3", "major"), "2.0.0");
  });

  it("handles multi-digit components", () => {
    assert.equal(nextVersion("0.9.99", "patch"), "0.9.100");
    assert.equal(nextVersion("0.9.99", "minor"), "0.10.0");
  });

  it("rejects a current version that is not MAJOR.MINOR.PATCH", () => {
    for (const current of ["1.2", "v1.2.3", "1.2.3-rc.1", "01.2.3"]) {
      assert.throws(() => nextVersion(current, "patch"), /current version must be MAJOR\.MINOR\.PATCH/, current);
    }
  });

  it("rejects an unknown level", () => {
    assert.throws(() => nextVersion("1.2.3", "huge"), /level must be one of major, minor, patch/);
  });
});

describe("bumpVersion", () => {
  const roots = [];
  after(() => {
    for (const root of roots) removeRepo(root);
  });

  function repoWithManifest(manifest) {
    const root = createRepo();
    roots.push(root);
    const packagePath = join(root, "package.json");
    writeFileSync(packagePath, `${JSON.stringify(manifest, null, 2)}\n`);
    commitFile(root, "README.md", "chore: seed repository");
    fixtureGit(root, ["add", "package.json"]);
    fixtureGit(root, ["commit", "-q", "-m", "chore: add manifest"]);
    return { root, packagePath };
  }

  it("writes the bumped version and keeps every other manifest field", () => {
    const { root, packagePath } = repoWithManifest({
      name: "bitig",
      version: "0.1.0",
      private: true,
      scripts: { test: "pnpm -r run test" },
    });

    const result = bumpVersion({ level: "minor", cwd: root, packagePath });

    assert.deepEqual(result, { current: "0.1.0", next: "0.2.0" });
    assert.equal(
      readFileSync(packagePath, "utf8"),
      `${JSON.stringify({ name: "bitig", version: "0.2.0", private: true, scripts: { test: "pnpm -r run test" } }, null, 2)}\n`,
    );
  });

  it("refuses a tree with uncommitted tracked changes and leaves the manifest unchanged", () => {
    const { root, packagePath } = repoWithManifest({ name: "bitig", version: "0.1.0" });
    const before = readFileSync(packagePath, "utf8");
    writeFileSync(join(root, "README.md"), "edited\n");
    fixtureGit(root, ["add", "README.md"]);

    assert.throws(() => bumpVersion({ level: "patch", cwd: root, packagePath }), /uncommitted changes/);
    assert.equal(readFileSync(packagePath, "utf8"), before);
  });

  it("ignores untracked files when deciding whether the tree is clean", () => {
    const { root, packagePath } = repoWithManifest({ name: "bitig", version: "0.1.0" });
    writeFileSync(join(root, "scratch.txt"), "not tracked\n");

    assert.deepEqual(bumpVersion({ level: "patch", cwd: root, packagePath }), { current: "0.1.0", next: "0.1.1" });
  });

  it("rejects a manifest whose version is not MAJOR.MINOR.PATCH and writes nothing", () => {
    const { root, packagePath } = repoWithManifest({ name: "bitig", version: "0.1" });
    const before = readFileSync(packagePath, "utf8");

    assert.throws(() => bumpVersion({ level: "patch", cwd: root, packagePath }), /version must be MAJOR\.MINOR\.PATCH/);
    assert.equal(readFileSync(packagePath, "utf8"), before);
  });
});
