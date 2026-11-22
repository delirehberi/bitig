// Runs Git in a repository and returns its trimmed standard output. Failures throw with Git's own message.
import { execFileSync } from "node:child_process";

const GIT_BINARY = "git";

export function git(cwd, args) {
  return execFileSync(GIT_BINARY, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

// Tracked files only: untracked files do not change a release, so they do not block one.
export function isWorkingTreeClean(cwd) {
  return git(cwd, ["status", "--porcelain", "--untracked-files=no"]) === "";
}
