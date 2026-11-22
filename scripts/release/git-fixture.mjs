// Helpers for tests that need a throwaway Git repository. Not a test file: the test runner skips it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FIXTURE_IDENTITY = {
  GIT_AUTHOR_NAME: "Release Test",
  GIT_AUTHOR_EMAIL: "release-test@example.invalid",
  GIT_COMMITTER_NAME: "Release Test",
  GIT_COMMITTER_EMAIL: "release-test@example.invalid",
};
// Signing is disabled so a developer's global GPG settings cannot make fixture commits or tags fail.
const FIXTURE_CONFIG = ["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"];

export function fixtureGit(cwd, args) {
  return execFileSync("git", [...FIXTURE_CONFIG, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...FIXTURE_IDENTITY },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function createRepo() {
  const root = mkdtempSync(join(tmpdir(), "bitig-release-"));
  fixtureGit(root, ["init", "-q", "-b", "main"]);
  // Repository-local identity and signing settings, so commits and tags work without a global Git setup.
  fixtureGit(root, ["config", "user.name", FIXTURE_IDENTITY.GIT_AUTHOR_NAME]);
  fixtureGit(root, ["config", "user.email", FIXTURE_IDENTITY.GIT_AUTHOR_EMAIL]);
  fixtureGit(root, ["config", "commit.gpgsign", "false"]);
  fixtureGit(root, ["config", "tag.gpgsign", "false"]);
  return root;
}

export function removeRepo(root) {
  rmSync(root, { recursive: true, force: true });
}

export function commitFile(cwd, name, subject, body = "") {
  writeFileSync(join(cwd, name), `${subject}\n`);
  fixtureGit(cwd, ["add", name]);
  fixtureGit(cwd, ["commit", "-q", "-m", subject, ...(body === "" ? [] : ["-m", body])]);
}
