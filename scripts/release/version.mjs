// Reads the application's semantic version. The root package.json is the single source:
// the worker, the web bundle and the CLI all report this value.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ROOT_PACKAGE_PATH = fileURLToPath(new URL("../../package.json", import.meta.url));

// SemVer 2.0.0 core version: MAJOR.MINOR.PATCH with no leading zeros and no pre-release or build suffix.
export const SEMVER_CORE_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function readRootVersion(packagePath = ROOT_PACKAGE_PATH) {
  const manifest = JSON.parse(readFileSync(packagePath, "utf8"));
  const version = manifest.version;
  if (typeof version !== "string" || !SEMVER_CORE_PATTERN.test(version)) {
    throw new Error(`${packagePath}: version must be MAJOR.MINOR.PATCH, got ${JSON.stringify(version)}`);
  }
  return version;
}
