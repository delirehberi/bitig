import { execFile } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { isBinaryInPath } from "./files";
import { createJsonMcpAdapter } from "./json-adapter";
import type { AgentAdapter, AgentContext } from "./types";

const execFileAsync = promisify(execFile);

/** Only the real home is edited through the CLI, unless a command runner is injected. */
function canUseClaudeCli(ctx: AgentContext): boolean {
  if (ctx.preferCliForClaude === false) return false;
  if (ctx.execCommand) return true;
  const isDefaultHome = path.resolve(ctx.homedir) === path.resolve(os.homedir());
  return isDefaultHome && isBinaryInPath("claude", ctx.env);
}

/** Runs `claude <args>`; `false` means the caller should edit the config file itself. */
async function runClaudeCli(ctx: AgentContext, args: string[]): Promise<boolean> {
  if (!canUseClaudeCli(ctx)) return false;
  const execFn =
    ctx.execCommand ??
    ((cmd: string, commandArgs: string[]) =>
      execFileAsync(cmd, commandArgs, { env: { ...process.env, ...ctx.env } }));
  try {
    await execFn("claude", args);
    return true;
  } catch {
    return false;
  }
}

export const claudeAdapter: AgentAdapter = createJsonMcpAdapter({
  id: "claude",
  name: "Claude Code",
  binaries: ["claude"],
  configRelPath: ".claude.json",
  detectRelDirs: [".claude"],
  containerKey: "mcpServers",
  buildEntry: ({ url, token }) => ({
    type: "http",
    url,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  }),
  preferCliCommand: (ctx, { url, token }) =>
    runClaudeCli(ctx, [
      "mcp",
      "add",
      "--transport",
      "http",
      "--scope",
      "user",
      "bitig",
      url,
      "--header",
      `Authorization: Bearer ${token}`,
    ]),
  removeCliCommand: (ctx) => runClaudeCli(ctx, ["mcp", "remove", "--scope", "user", "bitig"]),
});
