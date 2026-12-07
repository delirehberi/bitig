import { existsSync, promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseToml } from "smol-toml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claudeAdapter,
  codexAdapter,
  cursorAdapter,
  geminiAdapter,
  opencodeAdapter,
  windsurfAdapter,
  type AgentContext,
} from "./agents";

describe("@bitig/cli agent provisioning & non-destructive config merge", () => {
  let tempHome: string;
  let ctx: AgentContext;

  beforeEach(async () => {
    tempHome = await fs.mkdtemp(path.join(os.tmpdir(), "bitig-cli-unit-"));
    ctx = {
      homedir: tempHome,
      env: { PATH: "" },
      preferCliForClaude: false,
    };
  });

  afterEach(async () => {
    await fs.rm(tempHome, { recursive: true, force: true });
  });

  it("merges and disconnects ~/.claude.json without losing existing MCP servers or user settings and creates .bak", async () => {
    const claudePath = path.join(tempHome, ".claude.json");
    const initialClaude = {
      numStartups: 42,
      theme: "dark",
      mcpServers: {
        github: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-github"],
        },
      },
    };
    await fs.writeFile(claudePath, JSON.stringify(initialClaude, null, 2), "utf8");

    const res = await claudeAdapter.configure(ctx, {
      url: "https://bitig.emre.xyz/mcp",
      token: "btg_test_token_123",
    });

    expect(res.backupPath).toBe(`${claudePath}.bak`);
    expect(existsSync(`${claudePath}.bak`)).toBe(true);

    const backupParsed = JSON.parse(await fs.readFile(`${claudePath}.bak`, "utf8")) as Record<string, unknown>;
    expect(backupParsed).toEqual(initialClaude);

    const merged = JSON.parse(await fs.readFile(claudePath, "utf8")) as {
      numStartups: number;
      theme: string;
      mcpServers: Record<string, unknown>;
    };
    expect(merged.numStartups).toBe(42);
    expect(merged.theme).toBe("dark");
    expect(merged.mcpServers.github).toEqual(initialClaude.mcpServers.github);
    expect(merged.mcpServers.bitig).toEqual({
      type: "http",
      url: "https://bitig.emre.xyz/mcp",
      headers: {
        Authorization: "Bearer btg_test_token_123",
      },
    });
    expect(claudeAdapter.isConfigured(ctx)).toBe(true);

    const disc = await claudeAdapter.disconnect(ctx);
    expect(disc.removed).toBe(true);
    expect(claudeAdapter.isConfigured(ctx)).toBe(false);

    const afterDisconnect = JSON.parse(await fs.readFile(claudePath, "utf8")) as {
      numStartups: number;
      theme: string;
      mcpServers: Record<string, unknown>;
    };
    expect(afterDisconnect.numStartups).toBe(42);
    expect(afterDisconnect.theme).toBe("dark");
    expect(afterDisconnect.mcpServers.github).toEqual(initialClaude.mcpServers.github);
    expect(afterDisconnect.mcpServers.bitig).toBeUndefined();
  });

  it("prefers claude mcp add CLI command when available and falls back cleanly on error", async () => {
    const execCalls: { cmd: string; args: string[] }[] = [];
    const claudePath = path.join(tempHome, ".claude.json");

    const cliCtx: AgentContext = {
      homedir: tempHome,
      env: { PATH: "/usr/bin" },
      preferCliForClaude: true,
      execCommand: async (cmd, args) => {
        execCalls.push({ cmd, args });
        await fs.writeFile(
          claudePath,
          JSON.stringify({
            mcpServers: {
              bitig: {
                type: "http",
                url: "https://bitig.emre.xyz/mcp",
                headers: { Authorization: "Bearer btg_cli_token" },
              },
            },
          }),
          "utf8",
        );
        return { stdout: "Added", stderr: "" };
      },
    };

    const res = await claudeAdapter.configure(cliCtx, {
      url: "https://bitig.emre.xyz/mcp",
      token: "btg_cli_token",
    });

    expect(res.usedCliCommand).toBe(true);
    expect(execCalls[0]).toEqual({
      cmd: "claude",
      args: [
        "mcp",
        "add",
        "--transport",
        "http",
        "--scope",
        "user",
        "bitig",
        "https://bitig.emre.xyz/mcp",
        "--header",
        "Authorization: Bearer btg_cli_token",
      ],
    });
  });

  it("merges and disconnects ~/.codex/config.toml without losing existing TOML tables or MCP servers", async () => {
    const codexDir = path.join(tempHome, ".codex");
    const codexPath = path.join(codexDir, "config.toml");
    await fs.mkdir(codexDir, { recursive: true });

    const initialToml = `model = "gpt-5-codex"
approval_policy = "on-request"

[mcp_servers.existing_tool]
command = "npx"
args = ["-y", "some-mcp-server"]
`;
    await fs.writeFile(codexPath, initialToml, "utf8");

    const res = await codexAdapter.configure(ctx, {
      url: "https://bitig.emre.xyz/mcp",
      token: "btg_codex_secret",
    });

    expect(res.backupPath).toBe(`${codexPath}.bak`);
    expect(existsSync(`${codexPath}.bak`)).toBe(true);

    const mergedRaw = await fs.readFile(codexPath, "utf8");
    const merged = parseToml(mergedRaw) as {
      model: string;
      approval_policy: string;
      mcp_servers: Record<string, unknown>;
    };

    expect(merged.model).toBe("gpt-5-codex");
    expect(merged.approval_policy).toBe("on-request");
    expect(merged.mcp_servers.existing_tool).toEqual({
      command: "npx",
      args: ["-y", "some-mcp-server"],
    });
    expect(merged.mcp_servers.bitig).toEqual({
      url: "https://bitig.emre.xyz/mcp",
      http_headers: {
        Authorization: "Bearer btg_codex_secret",
      },
    });
    expect(codexAdapter.isConfigured(ctx)).toBe(true);

    const disc = await codexAdapter.disconnect(ctx);
    expect(disc.removed).toBe(true);
    expect(codexAdapter.isConfigured(ctx)).toBe(false);

    const afterRaw = await fs.readFile(codexPath, "utf8");
    const after = parseToml(afterRaw) as {
      model: string;
      approval_policy: string;
      mcp_servers: Record<string, unknown>;
    };
    expect(after.model).toBe("gpt-5-codex");
    expect(after.mcp_servers.existing_tool).toEqual({
      command: "npx",
      args: ["-y", "some-mcp-server"],
    });
    expect(after.mcp_servers.bitig).toBeUndefined();
  });

  it("merges and disconnects ~/.config/opencode/opencode.json (including JSONC comments) without losing settings", async () => {
    const opencodeDir = path.join(tempHome, ".config", "opencode");
    const opencodePath = path.join(opencodeDir, "opencode.json");
    await fs.mkdir(opencodeDir, { recursive: true });

    const initialJsonc = `{
  // User custom OpenCode config
  "$schema": "https://opencode.ai/config.json",
  "theme": "tokyonight",
  "mcp": {
    "sentry": {
      "type": "remote",
      "url": "https://mcp.sentry.dev/mcp",
    }
  }
}`;
    await fs.writeFile(opencodePath, initialJsonc, "utf8");

    const res = await opencodeAdapter.configure(ctx, {
      url: "https://bitig.emre.xyz/mcp",
      token: "btg_opencode_tok",
    });

    expect(res.backupPath).toBe(`${opencodePath}.bak`);
    expect(existsSync(`${opencodePath}.bak`)).toBe(true);

    const merged = JSON.parse(await fs.readFile(opencodePath, "utf8")) as {
      $schema: string;
      theme: string;
      mcp: Record<string, unknown>;
    };
    expect(merged.$schema).toBe("https://opencode.ai/config.json");
    expect(merged.theme).toBe("tokyonight");
    expect(merged.mcp.sentry).toEqual({
      type: "remote",
      url: "https://mcp.sentry.dev/mcp",
    });
    expect(merged.mcp.bitig).toEqual({
      type: "remote",
      url: "https://bitig.emre.xyz/mcp",
      headers: {
        Authorization: "Bearer btg_opencode_tok",
      },
    });

    const disc = await opencodeAdapter.disconnect(ctx);
    expect(disc.removed).toBe(true);

    const after = JSON.parse(await fs.readFile(opencodePath, "utf8")) as {
      theme: string;
      mcp: Record<string, unknown>;
    };
    expect(after.theme).toBe("tokyonight");
    expect(after.mcp.sentry).toBeDefined();
    expect(after.mcp.bitig).toBeUndefined();
  });

  it("merges and disconnects ~/.cursor/mcp.json, Windsurf, and Gemini CLI configs safely", async () => {
    const cursorDir = path.join(tempHome, ".cursor");
    const cursorPath = path.join(cursorDir, "mcp.json");
    await fs.mkdir(cursorDir, { recursive: true });
    await fs.writeFile(
      cursorPath,
      JSON.stringify({
        mcpServers: {
          postgres: { command: "mcp-postgres" },
        },
      }),
      "utf8",
    );

    const res = await cursorAdapter.configure(ctx, {
      url: "https://bitig.emre.xyz/mcp",
      token: "btg_cursor_tok",
    });
    expect(res.backupPath).toBe(`${cursorPath}.bak`);

    const merged = JSON.parse(await fs.readFile(cursorPath, "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(merged.mcpServers.postgres).toEqual({ command: "mcp-postgres" });
    expect(merged.mcpServers.bitig).toEqual({
      type: "http",
      url: "https://bitig.emre.xyz/mcp",
      headers: { Authorization: "Bearer btg_cursor_tok" },
    });

    await windsurfAdapter.configure(ctx, {
      url: "https://bitig.emre.xyz/mcp",
      token: "btg_windsurf_tok",
    });
    await geminiAdapter.configure(ctx, {
      url: "https://bitig.emre.xyz/mcp",
      token: "btg_gemini_tok",
    });
    expect(windsurfAdapter.isConfigured(ctx)).toBe(true);
    expect(geminiAdapter.isConfigured(ctx)).toBe(true);

    await cursorAdapter.disconnect(ctx);
    const afterCursor = JSON.parse(await fs.readFile(cursorPath, "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(afterCursor.mcpServers.postgres).toEqual({ command: "mcp-postgres" });
    expect(afterCursor.mcpServers.bitig).toBeUndefined();
  });
});
