/**
 * Normalize a relative repository path or glob pattern:
 * trims whitespace, converts backslashes to forward slashes, strips leading `./` and `/`,
 * and strips trailing `/` (unless empty).
 */
export function normalizePathGlob(glob: string): string {
  return glob
    .trim()
    .replace(/\\+/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\/{2,}/g, "/");
}
