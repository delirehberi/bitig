import { InMemoryStorage } from "@bitig/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect, it } from "vitest";
import { registerBitigTools } from "../register";

it("keeps the registered tool names, descriptions, annotations and input schemas stable", async () => {
  const server = new McpServer({ name: "bitig-test", version: "1.0.0" });
  registerBitigTools(server, new InMemoryStorage());
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "client-test", version: "1.0.0" }, { capabilities: {} });
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    await expect(JSON.stringify(tools, null, 2)).toMatchFileSnapshot("./__snapshots__/tool-list.json");
  } finally {
    await client.close();
    await server.close();
  }
});
