import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import {
  classifyCommit,
  findPreviousTag,
  generateChangelog,
  groupCommits,
  parseLog,
  renderSection,
  upsertSection,
} from "./changelog.mjs";
import { commitFile, createRepo, fixtureGit, removeRepo } from "./git-fixture.mjs";

const FIELD = "\x1f";
const RECORD = "\x1e";
const FULL_HASH = "0123456789abcdef0123456789abcdef01234567";

function commit(subject, body = "", hash = FULL_HASH) {
  return { hash, subject, body };
}

describe("parseLog", () => {
  it("splits records and fields, dropping the newline that separates records", () => {
    const raw = `${FULL_HASH}${FIELD}feat: one${FIELD}${RECORD}\n${FULL_HASH}${FIELD}fix: two${FIELD}body text${RECORD}`;
    assert.deepEqual(parseLog(raw), [
      { hash: FULL_HASH, subject: "feat: one", body: "" },
      { hash: FULL_HASH, subject: "fix: two", body: "body text" },
    ]);
  });

  it("returns no commits for empty output", () => {
    assert.deepEqual(parseLog(""), []);
  });
});

describe("classifyCommit", () => {
  it("maps a conventional commit to its type with scope and short hash", () => {
    assert.deepEqual(classifyCommit(commit("fix(build): run build first (BIT-220)")), {
      section: "fix",
      scope: "build",
      description: "run build first (BIT-220)",
      shortHash: "0123456",
    });
  });

  it("keeps a type-only conventional commit without a scope", () => {
    assert.equal(classifyCommit(commit("docs: explain releases")).scope, null);
  });

  it("marks a commit with ! as breaking", () => {
    assert.equal(classifyCommit(commit("feat(api)!: drop v1 routes")).section, "breaking");
  });

  it("marks a commit with a BREAKING CHANGE footer as breaking", () => {
    const entry = classifyCommit(commit("refactor: rename helper", "Details.\n\nBREAKING CHANGE: helper removed"));
    assert.equal(entry.section, "breaking");
  });

  it("maps a conventional type outside the known list to other", () => {
    assert.equal(classifyCommit(commit("style: reformat files")).section, "other");
  });

  it("lists a non-conventional subject verbatim under other", () => {
    assert.deepEqual(classifyCommit(commit("Update the readme")), {
      section: "other",
      scope: null,
      description: "Update the readme",
      shortHash: "0123456",
    });
  });

  it("marks a non-conventional commit with a BREAKING CHANGE footer as breaking", () => {
    const entry = classifyCommit(commit("Drop legacy routes", "BREAKING CHANGE: removed /v1 endpoints"));
    assert.equal(entry.section, "breaking");
  });

  it("skips release and deploy commits", () => {
    assert.equal(classifyCommit(commit("chore(release): v0.2.0")), null);
    assert.equal(classifyCommit(commit("chore(deploy): v0.2.1")), null);
  });
});

describe("groupCommits", () => {
  it("orders sections by the fixed heading order and omits empty ones", () => {
    const groups = groupCommits([
      commit("docs: guide"),
      commit("feat: new thing"),
      commit("feat!: remove thing"),
    ]);
    assert.deepEqual(
      groups.map((group) => group.title),
      ["Breaking changes", "Features", "Documentation"],
    );
  });

  it("keeps git log order inside a section", () => {
    const [group] = groupCommits([commit("fix: newer"), commit("fix: older")]);
    assert.deepEqual(
      group.entries.map((entry) => entry.description),
      ["newer", "older"],
    );
  });
});

describe("renderSection", () => {
  it("renders the version heading, date and grouped entries", () => {
    const section = renderSection({
      version: "0.2.0",
      date: "2026-11-20",
      groups: groupCommits([commit("feat(web): add sidebar version (BIT-224)")]),
    });
    assert.equal(
      section,
      "## [0.2.0] - 2026-11-20\n\n### Features\n\n- **web:** add sidebar version (BIT-224) (`0123456`)\n\n",
    );
  });

  it("states when a release has no notable changes", () => {
    const section = renderSection({ version: "0.1.1", date: "2026-11-20", groups: [] });
    assert.equal(section, "## [0.1.1] - 2026-11-20\n\nNo notable changes.\n\n");
  });
});

describe("upsertSection", () => {
  const first = renderSection({ version: "0.1.0", date: "2026-11-01", groups: [] });
  const second = renderSection({ version: "0.2.0", date: "2026-11-20", groups: [] });

  it("creates the file with a title and intro when there is none", () => {
    const result = upsertSection(null, "0.1.0", first);
    assert.match(result, /^# Changelog\n\nAll notable changes/);
    assert.ok(result.endsWith(`${first.trimEnd()}\n`));
  });

  it("inserts a new version above the existing ones", () => {
    const existing = upsertSection(null, "0.1.0", first);
    const result = upsertSection(existing, "0.2.0", second);
    assert.ok(result.indexOf("## [0.2.0]") < result.indexOf("## [0.1.0]"));
  });

  it("replaces a version section on rerun without duplicating it", () => {
    const existing = upsertSection(upsertSection(null, "0.1.0", first), "0.2.0", second);
    const regenerated = renderSection({ version: "0.2.0", date: "2026-11-21", groups: [] });
    const result = upsertSection(existing, "0.2.0", regenerated);
    assert.equal(result.match(/## \[0\.2\.0\]/g)?.length, 1);
    assert.ok(result.includes("## [0.2.0] - 2026-11-21"));
    assert.ok(result.includes("## [0.1.0] - 2026-11-01"));
  });

  it("appends the first version to a file that has a title but no versions", () => {
    const result = upsertSection("# Changelog\n", "0.1.0", first);
    assert.equal(result, `# Changelog\n\n${first.trimEnd()}\n`);
  });
});

describe("git history integration", () => {
  const roots = [];
  after(() => {
    for (const root of roots) removeRepo(root);
  });

  function newRepo() {
    const root = createRepo();
    roots.push(root);
    return root;
  }

  it("uses the whole history when the repository has no release tag", () => {
    const repo = newRepo();
    commitFile(repo, "a.txt", "feat: first feature");
    commitFile(repo, "b.txt", "fix: first fix");
    assert.equal(findPreviousTag(repo, "HEAD"), null);

    const { from, section } = generateChangelog({ cwd: repo, version: "0.1.0" });
    assert.equal(from, null);
    assert.match(section, /^## \[0\.1\.0\] - \d{4}-\d{2}-\d{2}\n\n### Features\n\n- first feature/);
    assert.ok(section.includes("### Bug fixes\n\n- first fix"));
  });

  it("covers only the commits after the previous release tag and ignores other tags", () => {
    const repo = newRepo();
    commitFile(repo, "a.txt", "feat: before the release");
    commitFile(repo, "release.txt", "chore(release): v0.1.0");
    fixtureGit(repo, ["tag", "-a", "v0.1.0", "-m", "v0.1.0"]);
    fixtureGit(repo, ["tag", "cli-v9.9.9"]);
    commitFile(repo, "c.txt", "fix(core): handle empty input (BIT-7)");
    commitFile(repo, "d.txt", "refactor: rename helper", "BREAKING CHANGE: helper removed");
    commitFile(repo, "e.txt", "Update the readme");

    assert.equal(findPreviousTag(repo, "HEAD"), "v0.1.0");
    const { from, section } = generateChangelog({ cwd: repo, version: "0.2.0" });
    assert.equal(from, "v0.1.0");
    assert.ok(!section.includes("before the release"));
    assert.ok(!section.includes("chore(release)"));
    assert.ok(section.includes("### Breaking changes\n\n- rename helper"));
    assert.ok(section.includes("- **core:** handle empty input (BIT-7)"));
    assert.ok(section.includes("### Other changes\n\n- Update the readme"));
  });

  it("still covers the previous range when the target version is already tagged", () => {
    const repo = newRepo();
    commitFile(repo, "a.txt", "feat: initial");
    fixtureGit(repo, ["tag", "-a", "v0.1.0", "-m", "v0.1.0"]);
    commitFile(repo, "b.txt", "fix: patched");
    fixtureGit(repo, ["tag", "-a", "v0.1.1", "-m", "v0.1.1"]);

    assert.equal(findPreviousTag(repo, "HEAD"), "v0.1.0");
    const { section } = generateChangelog({ cwd: repo, version: "0.1.1" });
    assert.ok(section.includes("- patched"));
    assert.ok(!section.includes("initial"));
  });

  it("rejects a version that is not MAJOR.MINOR.PATCH before reading history", () => {
    const repo = newRepo();
    commitFile(repo, "a.txt", "feat: anything");
    assert.throws(() => generateChangelog({ cwd: repo, version: "v0.2" }), /version must be MAJOR\.MINOR\.PATCH/);
  });
});
