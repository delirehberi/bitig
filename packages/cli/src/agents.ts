import * as path from "node:path";
import { createJsonMcpAdapter } from "./agents/json-adapter";
import { claudeAdapter } from "./agents/claude";
import { codexAdapter } from "./agents/codex";
import type { AgentAdapter, AgentContext } from "./agents/types";

export { claudeAdapter, codexAdapter };
export type { AgentAdapter, AgentContext, AgentId } from "./agents/types";

export const opencodeAdapter: AgentAdapter = createJsonMcpAdapter({
  id: "opencode",
  name: "OpenCode",
  binaries: ["opencode"],
  configRelPath: path.join(".config", "opencode", "opencode.json"),
  detectRelDirs: [path.join(".config", "opencode")],
  containerKey: "mcp",
  buildEntry: ({ url, token }) => ({
    type: "remote",
    url,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  }),
});

export const cursorAdapter: AgentAdapter = createJsonMcpAdapter({
  id: "cursor",
  name: "Cursor",
  binaries: ["cursor"],
  configRelPath: path.join(".cursor", "mcp.json"),
  detectRelDirs: [".cursor"],
  containerKey: "mcpServers",
  buildEntry: ({ url, token }) => ({
    type: "http",
    url,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  }),
});

export const windsurfAdapter: AgentAdapter = createJsonMcpAdapter({
  id: "windsurf",
  name: "Windsurf",
  binaries: ["windsurf"],
  configRelPath: path.join(".codeium", "windsurf", "mcp_config.json"),
  detectRelDirs: [path.join(".codeium", "windsurf"), ".windsurf"],
  containerKey: "mcpServers",
  buildEntry: ({ url, token }) => ({
    serverUrl: url,
    url,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  }),
});

export const geminiAdapter: AgentAdapter = createJsonMcpAdapter({
  id: "gemini",
  name: "Gemini CLI",
  binaries: ["gemini"],
  configRelPath: path.join(".gemini", "settings.json"),
  detectRelDirs: [".gemini"],
  containerKey: "mcpServers",
  buildEntry: ({ url, token }) => ({
    httpUrl: url,
    url,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  }),
});

export const ALL_AGENT_ADAPTERS: readonly AgentAdapter[] = [
  claudeAdapter,
  codexAdapter,
  opencodeAdapter,
  cursorAdapter,
  windsurfAdapter,
  geminiAdapter,
];

export function detectInstalledAgents(ctx: AgentContext): AgentAdapter[] {
  return ALL_AGENT_ADAPTERS.filter((adapter) => adapter.isDetected(ctx));
}
