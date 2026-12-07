import { existsSync } from "node:fs";
import * as path from "node:path";
import { backupFileIfExists, isBinaryInPath } from "./files";
import { hasJsonMcpKey, mergeJsonMcpKey, removeJsonMcpKey } from "./json-config";
import type {
  AgentAdapter,
  AgentConfigureResult,
  AgentConnectionConfig,
  AgentContext,
  AgentDisconnectResult,
  AgentId,
} from "./types";

export interface JsonMcpAdapterOptions {
  id: AgentId;
  name: string;
  binaries: readonly string[];
  configRelPath: string;
  detectRelDirs: readonly string[];
  containerKey: "mcpServers" | "mcp";
  buildEntry: (config: AgentConnectionConfig) => Record<string, unknown>;
  preferCliCommand?: (
    ctx: AgentContext,
    config: AgentConnectionConfig,
  ) => Promise<boolean>;
  removeCliCommand?: (ctx: AgentContext) => Promise<boolean>;
}

/** Whether any of the agent's config file, directories or binaries is present. */
export function isAgentPresent(adapter: AgentAdapter, ctx: AgentContext): boolean {
  return (
    existsSync(adapter.getConfigPath(ctx)) ||
    adapter.getDetectDirs(ctx).some((dir) => existsSync(dir)) ||
    adapter.binaries.some((binary) => isBinaryInPath(binary, ctx.env))
  );
}

async function configureJsonAgent(
  opts: JsonMcpAdapterOptions,
  configPath: string,
  { ctx, config }: { ctx: AgentContext; config: AgentConnectionConfig },
): Promise<AgentConfigureResult> {
  let usedCliCommand = false;
  let preCliBackup: string | null = null;

  if (opts.preferCliCommand) {
    preCliBackup = backupFileIfExists(configPath);
    usedCliCommand = await opts.preferCliCommand(ctx, config);
  }

  if (usedCliCommand && hasJsonMcpKey(configPath, opts.containerKey)) {
    return { agentId: opts.id, configPath, backupPath: preCliBackup, usedCliCommand: true };
  }

  const { backupPath } = mergeJsonMcpKey(configPath, opts.containerKey, opts.buildEntry(config));
  return { agentId: opts.id, configPath, backupPath: preCliBackup ?? backupPath, usedCliCommand };
}

export function createJsonMcpAdapter(opts: JsonMcpAdapterOptions): AgentAdapter {
  return {
    id: opts.id,
    name: opts.name,
    binaries: opts.binaries,
    getConfigPath(ctx: AgentContext): string {
      return path.join(ctx.homedir, opts.configRelPath);
    },
    getDetectDirs(ctx: AgentContext): readonly string[] {
      return opts.detectRelDirs.map((rel) => path.join(ctx.homedir, rel));
    },
    isDetected(ctx: AgentContext): boolean {
      return isAgentPresent(this, ctx);
    },
    isConfigured(ctx: AgentContext): boolean {
      return hasJsonMcpKey(this.getConfigPath(ctx), opts.containerKey);
    },
    configure(ctx: AgentContext, config: AgentConnectionConfig): Promise<AgentConfigureResult> {
      return configureJsonAgent(opts, this.getConfigPath(ctx), { ctx, config });
    },
    async disconnect(ctx: AgentContext): Promise<AgentDisconnectResult> {
      const configPath = this.getConfigPath(ctx);
      if (opts.removeCliCommand) {
        await opts.removeCliCommand(ctx);
      }
      const { backupPath, removed } = removeJsonMcpKey(configPath, opts.containerKey);
      return { agentId: opts.id, configPath, backupPath, removed };
    },
  };
}
