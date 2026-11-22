import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { ROOT_PACKAGE_PATH, readRootVersion } from "./version.mjs";

const fixtureDir = mkdtempSync(join(tmpdir(), "bitig-version-"));

after(() => {
  rmSync(fixtureDir, { recursive: true, force: true });
});

function writeManifest(name, content) {
  const path = join(fixtureDir, name);
  writeFileSync(path, content);
  return path;
}

describe("readRootVersion", () => {
  it("reads the version from the root package.json by default", () => {
    const manifest = JSON.parse(readFileSync(ROOT_PACKAGE_PATH, "utf8"));
    assert.equal(readRootVersion(), manifest.version);
  });

  it("returns a MAJOR.MINOR.PATCH version from a manifest", () => {
    const path = writeManifest("ok.json", JSON.stringify({ version: "10.20.30" }));
    assert.equal(readRootVersion(path), "10.20.30");
  });

  it("rejects a missing version", () => {
    const path = writeManifest("missing.json", JSON.stringify({ name: "bitig" }));
    assert.throws(() => readRootVersion(path), /version must be MAJOR\.MINOR\.PATCH, got undefined/);
  });

  it("rejects non-string and non-semver values", () => {
    for (const version of [1, "1.2", "01.2.3", "1.2.3-beta.1", "1.2.3+build", "v1.2.3"]) {
      const path = writeManifest("bad.json", JSON.stringify({ version }));
      assert.throws(() => readRootVersion(path), /version must be MAJOR\.MINOR\.PATCH/, `accepted ${String(version)}`);
    }
  });
});
