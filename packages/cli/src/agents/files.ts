import { copyFileSync, existsSync, statSync } from "node:fs";
import * as path from "node:path";

function isExecutableFile(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isFile();
  } catch {
    return false; // Ignore unreadable PATH entries
  }
}

export function isBinaryInPath(
  binary: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const dirs = (env.PATH ?? "").split(path.delimiter).filter((d) => d.length > 0);
  const extensions = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  return dirs.some((dir) =>
    extensions.some((ext) => isExecutableFile(path.join(dir, `${binary}${ext}`))),
  );
}

export function backupFileIfExists(filePath: string): string | null {
  if (!existsSync(filePath)) {
    return null;
  }
  const backupPath = `${filePath}.bak`;
  copyFileSync(filePath, backupPath);
  return backupPath;
}


export function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
