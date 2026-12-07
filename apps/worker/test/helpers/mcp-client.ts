import { exports } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { TEST_MCP_TOKEN } from "../constants";

export const BASE_URL = "https://bitig.test";

class WebStreamableTransport implements Transport {
  private readonly inner: StreamableHTTPClientTransport;

  constructor(url: URL, options: ConstructorParameters<typeof StreamableHTTPClientTransport>[1]) {
    this.inner = new StreamableHTTPClientTransport(url, options);
  }

  start(): Promise<void> {
    return this.inner.start();
  }

  send(message: Parameters<Transport["send"]>[0], options?: Parameters<Transport["send"]>[1]): Promise<void> {
    return this.inner.send(message, options);
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  set onclose(handler: () => void) {
    this.inner.onclose = handler;
  }

  set onerror(handler: (error: Error) => void) {
    this.inner.onerror = handler;
  }

  set onmessage(handler: NonNullable<Transport["onmessage"]>) {
    this.inner.onmessage = handler;
  }
}

/** Connects with the header token by default, or with `?token=` and no header when `urlToken` is given. */
export function createMcpClient(
  token: string = TEST_MCP_TOKEN,
  urlToken?: string,
): {
  client: Client;
  transport: Transport;
} {
  const url = new URL(`${BASE_URL}/mcp`);
  if (urlToken !== undefined) url.searchParams.set("token", urlToken);
  const transport = new WebStreamableTransport(url, {
    requestInit: urlToken === undefined ? { headers: { Authorization: `Bearer ${token}` } } : {},
    fetch: (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      return exports.default.fetch(request);
    },
  });

  const client = new Client({ name: "mcp-test-client", version: "1.0.0" }, { capabilities: {} });
  return { client, transport };
}

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

/** Text of a tool result's first content block, if it has one. */
export function toolText(result: ToolResult): string | undefined {
  return (result.content as { text: string }[])[0]?.text;
}

export function toolJson(result: ToolResult, fallback = "{}"): unknown {
  return JSON.parse(toolText(result) ?? fallback);
}
