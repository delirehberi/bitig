import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const DEFAULT_MCP_URL = "https://bitig.emre.xyz/mcp";

export interface BitigCredentials {
  readonly token: string;
  readonly url: string;
  readonly updatedAt: string;
}

export function getCredentialsConfigPath(
  homedir: string = os.homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const xdgConfig = env.XDG_CONFIG_HOME?.trim();
  const baseDir = xdgConfig && xdgConfig.length > 0 ? xdgConfig : path.join(homedir, ".config");
  return path.join(baseDir, "bitig", "config.json");
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function parseCredentials(raw: unknown): BitigCredentials | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const token = nonBlank(record.token);
  if (token === undefined) return null;
  return {
    token,
    url: nonBlank(record.url) ?? DEFAULT_MCP_URL,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
  };
}

export function loadSavedCredentials(
  homedir: string = os.homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): BitigCredentials | null {
  const configPath = getCredentialsConfigPath(homedir, env);
  if (!existsSync(configPath)) {
    return null;
  }
  try {
    return parseCredentials(JSON.parse(readFileSync(configPath, "utf8")) as unknown);
  } catch {
    return null;
  }
}

export function saveCredentials(
  credentials: BitigCredentials,
  homedir: string = os.homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const configPath = getCredentialsConfigPath(homedir, env);
  const dir = path.dirname(configPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  let existing: Record<string, unknown> = {};
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    } catch {
      existing = {};
    }
  }

  const merged = {
    ...existing,
    token: credentials.token,
    url: credentials.url,
    updatedAt: credentials.updatedAt,
  };

  writeFileSync(configPath, `${JSON.stringify(merged, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  chmodSync(configPath, 0o600);
  return configPath;
}

export function removeSavedCredentials(
  homedir: string = os.homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const configPath = getCredentialsConfigPath(homedir, env);
  if (!existsSync(configPath)) {
    return false;
  }
  rmSync(configPath, { force: true });
  return true;
}
