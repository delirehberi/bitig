import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCredentialsConfigPath, loadSavedCredentials } from "./auth";
import { runCli } from "./index";
import { getAgentSkillPaths, hasAgentSkillsInstalled } from "./skills";

describe("@bitig/cli agent provisioning & non-destructive config merge", () => {
  let tempHome: string;

  beforeEach(async () => {
    tempHome = await fs.mkdtemp(path.join(os.tmpdir(), "bitig-cli-unit-"));
  });

  afterEach(async () => {
    await fs.rm(tempHome, { recursive: true, force: true });
  });

  it("runs connect (--token --yes --url), status (--json), and disconnect end-to-end", async () => {
    // Pre-create agent directories so auto-discovery detects Claude, Codex, OpenCode, and Cursor
    await fs.mkdir(path.join(tempHome, ".claude"), { recursive: true });
    await fs.mkdir(path.join(tempHome, ".codex"), { recursive: true });
    await fs.mkdir(path.join(tempHome, ".config", "opencode"), { recursive: true });
    await fs.mkdir(path.join(tempHome, ".cursor"), { recursive: true });

    const mockFetch: typeof fetch = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              serverInfo: { name: "bitig", version: "1.0.0" },
            },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      ),
    );

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const connectCode = await runCli(
        [
          "node",
          "bitig",
          "connect",
          "--token",
          "btg_headless_token",
          "--url",
          "https://selfhosted.bitig.test/mcp",
          "--yes",
        ],
        {
          homedir: tempHome,
          env: { PATH: "" },
          fetchFn: mockFetch,
          preferCliForClaude: false,
        },
      );
      expect(connectCode).toBe(0);

      // Verify ~/.config/bitig/config.json permissions (0600) and contents
      const credPath = getCredentialsConfigPath(tempHome, {});
      const stat = await fs.stat(credPath);
      expect(stat.mode & 0o777).toBe(0o600);

      const savedCreds = loadSavedCredentials(tempHome, {});
      expect(savedCreds?.token).toBe("btg_headless_token");
      expect(savedCreds?.url).toBe("https://selfhosted.bitig.test/mcp");

      // Verify skills were provisioned across Claude, Codex, and OpenCode
      for (const id of ["claude", "codex", "opencode", "cursor"] as const) {
        expect(hasAgentSkillsInstalled(id, tempHome)).toBe(true);
        for (const skillPath of getAgentSkillPaths(id, tempHome)) {
          const content = await fs.readFile(skillPath, "utf8");
          expect(content).toContain("in_progress");
          expect(content).toContain("in_review");
        }
      }

      // Run status --json
      logSpy.mockClear();
      const statusCode = await runCli(["node", "bitig", "status", "--json"], {
        homedir: tempHome,
        env: { PATH: "" },
        fetchFn: mockFetch,
      });
      expect(statusCode).toBe(0);

      const statusPayload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as {
        connected: boolean;
        url: string;
        agents: { id: string; mcpConfigured: boolean; skillsInstalled: boolean }[];
      };
      expect(statusPayload.connected).toBe(true);
      expect(statusPayload.url).toBe("https://selfhosted.bitig.test/mcp");
      const claudeStatus = statusPayload.agents.find((a) => a.id === "claude");
      expect(claudeStatus?.mcpConfigured).toBe(true);
      expect(claudeStatus?.skillsInstalled).toBe(true);

      // Run disconnect
      const disconnectCode = await runCli(["node", "bitig", "disconnect", "--yes"], {
        homedir: tempHome,
        env: { PATH: "" },
        preferCliForClaude: false,
      });
      expect(disconnectCode).toBe(0);

      for (const id of ["claude", "codex", "opencode", "cursor"] as const) {
        expect(hasAgentSkillsInstalled(id, tempHome)).toBe(false);
      }
      expect(loadSavedCredentials(tempHome, {})).toBeNull();
    } finally {
      logSpy.mockRestore();
    }
  });
});
