import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { asObject, backupFileIfExists } from "./files";

/** The index just past the string literal opening at `start`, honouring backslash escapes. */
function stringEnd(input: string, start: number): number {
  const quote = input[start];
  let i = start + 1;
  while (i < input.length && input[i] !== quote) {
    i += input[i] === "\\" ? 2 : 1;
  }
  return i + 1;
}

/** The index just past the comment opening at `start`, or `start` when none opens there. */
function commentEnd(input: string, start: number): number {
  if (input.startsWith("//", start)) {
    const newline = input.indexOf("\n", start + 2);
    return newline < 0 ? input.length : newline;
  }
  if (input.startsWith("/*", start)) {
    const close = input.indexOf("*/", start + 2);
    return close < 0 ? input.length : close + 2;
  }
  return start;
}

function stripJsonCommentsAndTrailingCommas(input: string): string {
  let out = "";
  let i = 0;

  while (i < input.length) {
    const afterComment = commentEnd(input, i);
    if (afterComment > i) {
      i = afterComment;
      continue;
    }
    const end = input[i] === '"' || input[i] === "'" ? stringEnd(input, i) : i + 1;
    out += input.slice(i, end);
    i = end;
  }

  return out.replace(/,\s*([}\]])/g, "$1");
}

function parseJsonOrJsoncObject(content: string, filePath: string): Record<string, unknown> {
  const trimmed = content.trim();
  if (trimmed.length === 0) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    try {
      parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(trimmed)) as unknown;
    } catch (err) {
      throw new Error(
        `Failed to parse JSON config at ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Expected top-level JSON object in ${filePath}`);
  }
  return { ...(parsed as Record<string, unknown>) };
}

function readJsonFileOrEmpty(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) {
    return {};
  }
  const raw = readFileSync(filePath, "utf8");
  return parseJsonOrJsoncObject(raw, filePath);
}

function writeJsonFile(filePath: string, data: Record<string, unknown>): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export function mergeJsonMcpKey(
  filePath: string,
  containerKey: "mcpServers" | "mcp",
  bitigPayload: Record<string, unknown>,
): { backupPath: string | null } {
  const existing = readJsonFileOrEmpty(filePath);
  const backupPath = backupFileIfExists(filePath);

  const containerObj = { ...asObject(existing[containerKey]) };
  const bitigObj = { ...asObject(containerObj.bitig), ...bitigPayload };

  containerObj.bitig = bitigObj;
  existing[containerKey] = containerObj;

  writeJsonFile(filePath, existing);
  return { backupPath };
}

export function removeJsonMcpKey(
  filePath: string,
  containerKey: "mcpServers" | "mcp",
): { backupPath: string | null; removed: boolean } {
  if (!existsSync(filePath)) {
    return { backupPath: null, removed: false };
  }

  const existing = readJsonFileOrEmpty(filePath);
  const currentContainer = asObject(existing[containerKey]);
  if (!currentContainer || !("bitig" in currentContainer)) {
    return { backupPath: null, removed: false };
  }

  const backupPath = backupFileIfExists(filePath);
  const containerObj = { ...currentContainer };
  delete containerObj.bitig;
  existing[containerKey] = containerObj;

  writeJsonFile(filePath, existing);
  return { backupPath, removed: true };
}

export function hasJsonMcpKey(filePath: string, containerKey: "mcpServers" | "mcp"): boolean {
  if (!existsSync(filePath)) {
    return false;
  }
  try {
    const existing = readJsonFileOrEmpty(filePath);
    const container = asObject(existing[containerKey]);
    return container !== undefined && "bitig" in container;
  } catch {
    return false;
  }
}
