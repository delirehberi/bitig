import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InMemoryStorage } from "@bitig/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";
import { registerBitigTools } from "../register";
import { extractGeneratedMcpBlock, formatArchitectureMcpToolsBlock, formatReadmeMcpToolsBlock } from "./doc-tool-list";

const README_PATH = fileURLToPath(new URL("../../../../README.md", import.meta.url));
const ARCHITECTURE_PATH = fileURLToPath(new URL("../../../../docs/architecture.md", import.meta.url));
const MCP_REFERENCE_PATH = fileURLToPath(
  new URL("../../../../docs/site/current/reference/mcp-tools.md", import.meta.url),
);
const GENERATE_MCP_DOCS_SCRIPT = fileURLToPath(new URL("../../../../scripts/generate-mcp-docs.mjs", import.meta.url));

async function listRegisteredTools() {
  const server = new McpServer({ name: "bitig-test", version: "1.0.0" });
  registerBitigTools(server, new InMemoryStorage());
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "client-test", version: "1.0.0" }, { capabilities: {} });
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    return tools;
  } finally {
    await client.close();
    await server.close();
  }
}

describe("MCP tool registration and documentation parity", () => {
  it("keeps the registered tool names, descriptions, annotations and input schemas stable", async () => {
    const tools = await listRegisteredTools();
    await expect(JSON.stringify(tools, null, 2)).toMatchFileSnapshot("./__snapshots__/tool-list.json");
  });

  it("keeps README.md and docs/architecture.md tool lists in sync with register.ts", async () => {
    const tools = await listRegisteredTools();
    const readme = readFileSync(README_PATH, "utf8");
    const architecture = readFileSync(ARCHITECTURE_PATH, "utf8");

    expect(extractGeneratedMcpBlock(readme, "README.md")).toBe(formatReadmeMcpToolsBlock(tools));
    expect(extractGeneratedMcpBlock(architecture, "docs/architecture.md")).toBe(formatArchitectureMcpToolsBlock(tools));
  });

  it("keeps docs/site/current/reference/mcp-tools.md in sync via generate-mcp-docs.mjs --check", async () => {
    const tools = await listRegisteredTools();
    expect(() =>
      execFileSync(process.execPath, [GENERATE_MCP_DOCS_SCRIPT, "--check"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    ).not.toThrow();

    const referenceDoc = readFileSync(MCP_REFERENCE_PATH, "utf8");
    for (const tool of tools) {
      expect(referenceDoc).toContain(`### \`${tool.name}\``);
    }
  });
});
