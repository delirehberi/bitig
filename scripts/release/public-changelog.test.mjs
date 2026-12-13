import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { commitFile, createRepo, fixtureGit, removeRepo } from "./git-fixture.mjs";
import {
  classifyPublicCommit,
  emptyPublicChangelog,
  generatePublicDeploySection,
  groupPublicCommits,
  PUBLIC_CHANGELOG_INTRO,
  PUBLIC_CHANGELOG_TITLE,
  writePublicDeployChangelog,
} from "./public-changelog.mjs";

const FULL_HASH = "0123456789abcdef0123456789abcdef01234567";

function commit(subject, body = "", hash = FULL_HASH) {
  return { hash, subject, body };
}

const roots = [];
after(() => {
  for (const root of roots) removeRepo(root);
});

describe("classifyPublicCommit", () => {
  it("maps feat commits to Features, including breaking feats", () => {
    assert.deepEqual(classifyPublicCommit(commit("feat(web): add filter")), {
      section: "feat",
      scope: "web",
      description: "add filter",
      shortHash: "0123456",
    });
    assert.equal(classifyPublicCommit(commit("feat(api)!: remove field")).section, "feat");
  });

  it("maps deprecate types and DEPRECATED footers to Deprecated", () => {
    assert.equal(classifyPublicCommit(commit("deprecate(api): drop /v1")).section, "deprecated");
    assert.equal(classifyPublicCommit(commit("deprecated: old flag")).section, "deprecated");
    assert.equal(
      classifyPublicCommit(commit("chore(api): stop accepting X", "DEPRECATED: header X")).section,
      "deprecated",
    );
    assert.equal(
      classifyPublicCommit(commit("Stop accepting legacy tokens", "DEPRECATED: legacy tokens")).section,
      "deprecated",
    );
  });

  it("skips non-user-facing and release/deploy commits", () => {
    assert.equal(classifyPublicCommit(commit("fix: bug")), null);
    assert.equal(classifyPublicCommit(commit("docs: guide")), null);
    assert.equal(classifyPublicCommit(commit("chore(deploy): v0.3.0")), null);
    assert.equal(classifyPublicCommit(commit("chore(release): v0.2.0")), null);
  });
});

describe("groupPublicCommits / generatePublicDeploySection", () => {
  it("orders Features then Deprecated and omits empty groups", () => {
    const groups = groupPublicCommits([
      commit("deprecate: old path"),
      commit("feat: new thing"),
      commit("fix: ignored"),
    ]);
    assert.deepEqual(
      groups.map((group) => group.title),
      ["Features", "Deprecated"],
    );
  });

  it("renders a version section with features and deprecations", () => {
    const section = generatePublicDeploySection({
      version: "0.3.0",
      date: "2026-12-11",
      commits: [commit("feat(worker): changelog endpoint"), commit("deprecate: legacy health payload")],
    });
    assert.match(section, /^## \[0\.3\.0\] - 2026-12-11\n/);
    assert.match(section, /### Features/);
    assert.match(section, /changelog endpoint/);
    assert.match(section, /### Deprecated/);
    assert.match(section, /legacy health payload/);
  });

  it("renders a placeholder when there are no user-facing commits", () => {
    const section = generatePublicDeploySection({
      version: "0.3.1",
      date: "2026-12-11",
      commits: [commit("fix: only a fix")],
    });
    assert.match(section, /No notable user-facing changes\./);
  });
});

describe("writePublicDeployChangelog", () => {
  it("creates CHANGELOG.public.md with the public title and newest-first sections", () => {
    const root = createRepo();
    roots.push(root);
    writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "bitig", version: "0.1.0" }, null, 2)}\n`);
    fixtureGit(root, ["add", "package.json"]);
    fixtureGit(root, ["commit", "-q", "-m", "chore: add manifest"]);
    commitFile(root, "a.txt", "feat: first");
    const head = fixtureGit(root, ["rev-parse", "HEAD"]);
    const path = join(root, "CHANGELOG.public.md");

    writePublicDeployChangelog({
      cwd: root,
      changelogPath: path,
      version: "0.2.0",
      to: head,
      commits: [commit("feat: first")],
    });
    writePublicDeployChangelog({
      cwd: root,
      changelogPath: path,
      version: "0.3.0",
      to: head,
      commits: [commit("feat: second")],
    });

    const text = readFileSync(path, "utf8");
    assert.ok(text.startsWith(`${PUBLIC_CHANGELOG_TITLE}\n\n${PUBLIC_CHANGELOG_INTRO}`));
    assert.ok(text.indexOf("## [0.3.0]") < text.indexOf("## [0.2.0]"));
  });

  it("emptyPublicChangelog matches the seed header", () => {
    assert.match(emptyPublicChangelog(), new RegExp(`^${PUBLIC_CHANGELOG_TITLE}`));
  });
});
