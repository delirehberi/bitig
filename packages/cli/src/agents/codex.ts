import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { asObject, backupFileIfExists } from "./files";
import { isAgentPresent } from "./json-adapter";
import type {
  AgentAdapter,
  AgentConfigureResult,
  AgentConnectionConfig,
  AgentContext,
  AgentDisconnectResult,
} from "./types";

function readTomlOrEmpty(configPath: string): Record<string, unknown> {
  if (!existsSync(configPath)) return {};
  const raw = readFileSync(configPath, "utf8");
  return raw.trim().length > 0 ? parseToml(raw) : {};
}

function writeToml(configPath: string, data: Record<string, unknown>): void {
  mkdirSync(path.dirname(configPath), { recursive: true });
  writeFileSync(configPath, `${stringifyToml(data).trimEnd()}\n`, "utf8");
}

function hasBitigServer(configPath: string): boolean {
  if (!existsSync(configPath)) return false;
  try {
    const parsed = parseToml(readFileSync(configPath, "utf8")) as Record<string, unknown>;
    const servers = asObject(parsed.mcp_servers);
    return servers !== undefined && "bitig" in servers;
  } catch {
    return false;
  }
}

function configureCodex(configPath: string, config: AgentConnectionConfig): AgentConfigureResult {
  const parsed = readTomlOrEmpty(configPath);
  const backupPath = backupFileIfExists(configPath);
  const servers = { ...asObject(parsed.mcp_servers) };
  servers.bitig = {
    ...asObject(servers.bitig),
    url: config.url,
    http_headers: { Authorization: `Bearer ${config.token}` },
  };
  parsed.mcp_servers = servers;
  writeToml(configPath, parsed);
  return { agentId: "codex", configPath, backupPath, usedCliCommand: false };
}

function disconnectCodex(configPath: string): AgentDisconnectResult {
  const parsed = readTomlOrEmpty(configPath);
  const current = asObject(parsed.mcp_servers);
  if (!current || !("bitig" in current)) {
    return { agentId: "codex", configPath, backupPath: null, removed: false };
  }
  const backupPath = backupFileIfExists(configPath);
  const servers = { ...current };
  delete servers.bitig;
  parsed.mcp_servers = servers;
  writeToml(configPath, parsed);
  return { agentId: "codex", configPath, backupPath, removed: true };
}

export const codexAdapter: AgentAdapter = {
  id: "codex",
  name: "OpenAI Codex CLI",
  binaries: ["codex"],
  getConfigPath(ctx: AgentContext): string {
    return path.join(ctx.homedir, ".codex", "config.toml");
  },
  getDetectDirs(ctx: AgentContext): readonly string[] {
    return [path.join(ctx.homedir, ".codex")];
  },
  isDetected(ctx: AgentContext): boolean {
    return isAgentPresent(this, ctx);
  },
  isConfigured(ctx: AgentContext): boolean {
    return hasBitigServer(this.getConfigPath(ctx));
  },
  configure(ctx: AgentContext, config: AgentConnectionConfig): Promise<AgentConfigureResult> {
    // Wrapped so a malformed config rejects instead of throwing synchronously.
    return new Promise((resolve) => {
      resolve(configureCodex(this.getConfigPath(ctx), config));
    });
  },
  disconnect(ctx: AgentContext): Promise<AgentDisconnectResult> {
    return new Promise((resolve) => {
      resolve(disconnectCodex(this.getConfigPath(ctx)));
    });
  },
};
