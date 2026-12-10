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

export interface CreateMcpClientOptions {
  readonly clientName?: string;
  readonly headers?: Record<string, string>;
  readonly query?: Record<string, string>;
}

function buildMcpUrl(urlToken: string | undefined, query: Record<string, string> | undefined): URL {
  const url = new URL(`${BASE_URL}/mcp`);
  if (urlToken !== undefined) url.searchParams.set("token", urlToken);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
  }
  return url;
}

function buildRequestInit(
  token: string,
  urlToken: string | undefined,
  extraHeaders: Record<string, string> | undefined,
): RequestInit {
  const headers: Record<string, string> = {
    ...(urlToken === undefined ? { Authorization: `Bearer ${token}` } : {}),
    ...extraHeaders,
  };
  return Object.keys(headers).length > 0 ? { headers } : {};
}

/** Connects with the header token by default, or with `?token=` and no header when `urlToken` is given. */
export function createMcpClient(
  token: string = TEST_MCP_TOKEN,
  urlToken?: string,
  options?: CreateMcpClientOptions,
): {
  client: Client;
  transport: Transport;
} {
  const transport = new WebStreamableTransport(buildMcpUrl(urlToken, options?.query), {
    requestInit: buildRequestInit(token, urlToken, options?.headers),
    fetch: (input: string | URL | Request, init?: RequestInit) => exports.default.fetch(new Request(input, init)),
  });
  const client = new Client({ name: options?.clientName ?? "mcp-test-client", version: "1.0.0" }, { capabilities: {} });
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
