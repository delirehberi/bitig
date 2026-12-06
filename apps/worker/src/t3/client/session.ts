import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { T3_ALLOWED_MCP_TOOLS, type T3AllowedMcpTool } from "@bitig/core";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parseT3ToolFailure, T3McpError } from "./errors";
import { Client } from "@modelcontextprotocol/sdk/client";
import { isRecord, omitUndefined, parseItems } from "../records";

/** JSON-RPC code the MCP SDK uses when a request exceeds its `timeout`. */
export const MCP_REQUEST_TIMEOUT_CODE: number = ErrorCode.RequestTimeout;

export interface T3CallOptions {
  /** Aborts the session, e.g. when the browser request that started it is cancelled. */
  readonly signal?: AbortSignal | undefined;
  /** Per-request timeout in milliseconds for connecting and each tool call. */
  readonly timeoutMs?: number | undefined;
}

export interface T3McpClientOptions {
  hostId?: string | undefined;
  mcpUrl: string;
  accessToken: string;
  fetchFn?: typeof fetch | undefined;
}

export function assertAllowedTool(name: string): asserts name is T3AllowedMcpTool {
  if (!(T3_ALLOWED_MCP_TOOLS as readonly string[]).includes(name)) {
    throw new T3McpError(
      "forbidden_tool",
      `Tool "${name}" is not in T3_ALLOWED_MCP_TOOLS; Bitig only calls allowlisted T3 tools`,
    );
  }
}

export class StreamableHttpAdapter implements Transport {
  readonly inner: StreamableHTTPClientTransport;

  constructor(url: URL, options: ConstructorParameters<typeof StreamableHTTPClientTransport>[1]) {
    this.inner = new StreamableHTTPClientTransport(url, options);
  }

  start(): Promise<void> {
    return this.inner.start();
  }

  send(
    message: Parameters<Transport["send"]>[0],
    options?: Parameters<Transport["send"]>[1],
  ): Promise<void> {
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

function isTextContentItem(item: unknown): item is { text: string } {
  return (
    typeof item === "object" &&
    item !== null &&
    "text" in item &&
    typeof item.text === "string"
  );
}

function parseJsonRecord(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    // Ignore non-JSON text blocks
    return undefined;
  }
}

export function extractToolPayload(result: {
  isError?: boolean | undefined;
  structuredContent?: unknown;
  content?: unknown;
}): Record<string, unknown> {
  const textItems = parseItems(result.content, (item) => (isTextContentItem(item) ? item.text : undefined));
  if (result.isError) {
    const [text] = textItems;
    throw new T3McpError("tool_error", text ?? "T3 MCP tool returned an error", parseT3ToolFailure(text));
  }
  if (isRecord(result.structuredContent)) {
    return result.structuredContent;
  }
  return textItems.map(parseJsonRecord).find((record) => record !== undefined) ?? {};
}

/** Calls one allowlisted T3 tool within an open MCP session. */
export type T3CallTool = (name: T3AllowedMcpTool, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

function toT3McpError(err: unknown, host: string, signal: AbortSignal | undefined): T3McpError {
  if (err instanceof T3McpError) {
    return err;
  }
  if (signal?.aborted) {
    return new T3McpError("aborted", "The T3 request was cancelled before it finished");
  }
  if (err instanceof McpError && err.code === MCP_REQUEST_TIMEOUT_CODE) {
    return new T3McpError("timeout", `T3 host "${host}" did not answer in time. Check that host's connection and retry.`);
  }
  const reason = err instanceof Error ? err.message : String(err);
  return new T3McpError("connection_error", `T3 host "${host}" is unreachable. Check that host's connection and retry. ${reason}`);
}

/** Opens an MCP session with a T3 host for the duration of `run`. */
export async function withT3Session<T>(
  connection: T3McpClientOptions,
  run: (callTool: T3CallTool) => Promise<T>,
  { signal, timeoutMs }: T3CallOptions = {},
): Promise<T> {
  const { hostId, mcpUrl, accessToken, fetchFn } = connection;
  const requestOptions = omitUndefined({ signal, timeout: timeoutMs });
  const transport = new StreamableHttpAdapter(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    ...(fetchFn ? { fetch: fetchFn } : {}),
  });
  const client = new Client({ name: "bitig-worker", version: "1.0.0" });

  try {
    signal?.throwIfAborted();
    await client.connect(transport, requestOptions);
    return await run(async (name, args) => {
      assertAllowedTool(name);
      signal?.throwIfAborted();
      const result = await client.callTool({ name, arguments: args }, undefined, requestOptions);
      return extractToolPayload(
        result as unknown as {
          isError?: boolean | undefined;
          structuredContent?: unknown;
          content?: unknown;
        },
      );
    });
  } catch (err) {
    throw toT3McpError(err, hostId ?? mcpUrl, signal);
  } finally {
    await transport.inner.terminateSession().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}
