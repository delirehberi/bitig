// Fails when lint suppressions grow relative to a base ref (normally the PR's base branch).
// Two baselines are guarded:
//   1. The total suppression count in eslint-suppressions.json (ESLint bulk suppressions).
//   2. The number of `eslint-disable` directives that name one of the size/complexity rules.
// Removing suppressions always passes; any increase in either count fails the check.
// Usage: node scripts/check-suppressions.mjs <base-ref>   (e.g. origin/master)
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const GIT_BINARY = "git";
const SUPPRESSIONS_PATH = "eslint-suppressions.json";
const THIS_SCRIPT_PATH = "scripts/check-suppressions.mjs";
const GIT_GREP_NO_MATCH_STATUS = 1;
const SIZE_RULES = ["max-lines", "max-lines-per-function", "complexity", "max-depth", "max-params"];
const DISABLE_DIRECTIVE_PATTERN = `eslint-disable(-next-line|-line)?[[:space:]]+[^*]*\\b(${SIZE_RULES.join("|")})\\b`;
const USAGE_EXIT_CODE = 2;
const FAILURE_EXIT_CODE = 1;

function runGit(args) {
  const result = spawnSync(GIT_BINARY, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) {
    throw new Error(`running git ${args.join(" ")}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} exited with ${String(result.status)}: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function baseHasFile(baseRef, filePath) {
  const result = spawnSync(GIT_BINARY, ["cat-file", "-e", `${baseRef}:${filePath}`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) {
    throw new Error(`running git cat-file -e ${baseRef}:${filePath}: ${result.error.message}`);
  }
  return result.status === 0;
}

// `git grep` exits 1 when nothing matches; that is an empty result, not a failure.
function countDisableDirectives(revision) {
  const args = ["grep", "-I", "-n", "-E", DISABLE_DIRECTIVE_PATTERN];
  if (revision !== undefined) {
    args.push(revision);
  }
  args.push("--", `:(exclude)${THIS_SCRIPT_PATH}`);
  const result = spawnSync(GIT_BINARY, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status === GIT_GREP_NO_MATCH_STATUS) {
    return 0;
  }
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} exited with ${String(result.status)}: ${result.stderr.trim()}`);
  }
  return result.stdout.split("\n").filter((line) => line.length > 0).length;
}

function countSuppressions(suppressionsJson) {
  let total = 0;
  for (const rules of Object.values(suppressionsJson)) {
    for (const entry of Object.values(rules)) {
      total += entry.count;
    }
  }
  return total;
}

function parseSuppressions(source, origin) {
  const parsed = JSON.parse(source);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${origin} is not a JSON object of file -> rule -> { count }`);
  }
  return parsed;
}

function readBaseSuppressions(baseRef) {
  if (!baseHasFile(baseRef, SUPPRESSIONS_PATH)) {
    return {};
  }
  return parseSuppressions(runGit(["show", `${baseRef}:${SUPPRESSIONS_PATH}`]), `${baseRef}:${SUPPRESSIONS_PATH}`);
}

function readHeadSuppressions() {
  if (!existsSync(SUPPRESSIONS_PATH)) {
    return {};
  }
  return parseSuppressions(readFileSync(SUPPRESSIONS_PATH, "utf8"), SUPPRESSIONS_PATH);
}

function reportIncrease(label, baseValue, headValue) {
  process.stderr.write(`${label} increased: ${String(baseValue)} -> ${String(headValue)}\n`);
}

function main(argv) {
  const baseRef = argv[0];
  if (baseRef === undefined || baseRef.length === 0) {
    process.stderr.write("usage: node scripts/check-suppressions.mjs <base-ref>\n");
    return USAGE_EXIT_CODE;
  }

  const baseSuppressions = readBaseSuppressions(baseRef);
  const headSuppressions = readHeadSuppressions();
  const baseTotal = countSuppressions(baseSuppressions);
  const headTotal = countSuppressions(headSuppressions);
  const baseDisables = countDisableDirectives(baseRef);
  const headDisables = countDisableDirectives();

  let failed = false;
  if (headTotal > baseTotal) {
    reportIncrease(`eslint-suppressions.json total count (vs ${baseRef})`, baseTotal, headTotal);
    failed = true;
  }
  if (headDisables > baseDisables) {
    reportIncrease(`eslint-disable directives for size/complexity rules (vs ${baseRef})`, baseDisables, headDisables);
    failed = true;
  }
  if (failed) {
    process.stderr.write("Do not add suppressions. Fix the violation or split the code instead.\n");
    return FAILURE_EXIT_CODE;
  }
  process.stdout.write(
    `suppressions ok: total ${String(headTotal)} (base ${String(baseTotal)}), size/complexity disables ${String(headDisables)} (base ${String(baseDisables)})\n`,
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`check-suppressions: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = FAILURE_EXIT_CODE;
  }
}
