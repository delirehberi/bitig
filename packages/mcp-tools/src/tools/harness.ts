/**
 * Test harness: an in-memory MCP client connected to a Bitig server over an in-memory storage.
 */
import { InMemoryStorage } from "@bitig/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect } from "vitest";
import { registerBitigTools } from "../register";
import type { RegisterBitigToolsOptions } from "../options";

export interface TaskResult {
  id: string;
  code: string;
  title: string;
  status: string;
}

export interface Harness {
  readonly storage: InMemoryStorage;
  readonly server: McpServer;
  readonly client: Client;
  /** Calls a tool; `data` is the parsed JSON result, or the error text when the call failed. */
  readonly call: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; isError: boolean }>;
  /** Calls a tool that must succeed and returns the task it produced. */
  readonly task: (name: string, args: Record<string, unknown>) => Promise<TaskResult>;
  /** What a person does in the web UI or CLI; agents have no MCP tool for it. */
  readonly approve: (id: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

export async function openHarness(
  options?: RegisterBitigToolsOptions,
  storage = new InMemoryStorage(),
): Promise<Harness> {
  const server = new McpServer({ name: "bitig-test", version: "1.0.0" });
  registerBitigTools(server, storage, options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "client-test", version: "1.0.0" }, { capabilities: {} });
  await client.connect(clientTransport);

  const call: Harness["call"] = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? "null";
    const data: unknown = result.isError ? text : JSON.parse(text);
    return { data, isError: result.isError === true };
  };
  return {
    storage,
    server,
    client,
    call,
    task: async (name, args) => {
      const { data, isError } = await call(name, args);
      expect(isError).toBe(false);
      return data as TaskResult;
    },
    approve: async (id) => {
      await storage.updateTask(id, { pendingApproval: null });
    },
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

/** The parsed JSON text of a tool result; `{}` when the result has no text. */
export function parseResult(result: object): unknown {
  const { content } = result as { content?: { text: string }[] };
  return JSON.parse(content?.[0]?.text ?? "{}");
}
