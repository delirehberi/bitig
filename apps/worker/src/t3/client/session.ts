import { ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { T3_ALLOWED_MCP_TOOLS, type T3AllowedMcpTool } from "@bitig/core";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parseT3ToolFailure, T3McpError } from "./errors";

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

export function extractToolPayload(result: {
  isError?: boolean | undefined;
  structuredContent?: unknown;
  content?: unknown;
}): Record<string, unknown> {
  const contentItems: unknown[] = Array.isArray(result.content)
    ? result.content
    : [];

  if (result.isError) {
    const firstText = contentItems.find(isTextContentItem);
    throw new T3McpError(
      "tool_error",
      firstText?.text ?? "T3 MCP tool returned an error",
      parseT3ToolFailure(firstText?.text),
    );
  }

  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as Record<string, unknown>;
  }

  for (const item of contentItems) {
    if (isTextContentItem(item)) {
      try {
        const parsed: unknown = JSON.parse(item.text);
        if (parsed && typeof parsed === "object") {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore non-JSON text blocks
      }
    }
  }
  return {};
}
