/**
 * Resolution of the acting client name for MCP tool calls.
 */
import { TASK_ACTOR_MAX } from "@bitig/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const GENERIC_USER_AGENTS =
  /^(?:node(?:-fetch)?|undici|mozilla|curl|fetch|okhttp|axios|python-requests|go-http-client)(?:\/|\s|$)/i;

export interface McpExtraLike {
  readonly requestInfo?:
    | {
        readonly headers?: Record<string, string | string[] | undefined>;
        readonly url?: URL;
      }
    | undefined;
}

function getHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      const str = Array.isArray(value) ? value[0] : value;
      const trimmed = str?.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

function normalizeActor(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, TASK_ACTOR_MAX);
}

/** The actor a request names itself: an agent header, or the `agent` query parameter. */
function requestActor(extra: McpExtraLike | undefined): string | undefined {
  const headers = extra?.requestInfo?.headers;
  return normalizeActor(
    getHeader(headers, "x-bitig-agent") ??
      getHeader(headers, "x-agent-name") ??
      getHeader(headers, "x-mcp-client-name") ??
      extra?.requestInfo?.url?.searchParams.get("agent") ??
      undefined,
  );
}

/** The product token of a non-generic `User-Agent` header. */
function userAgentActor(extra: McpExtraLike | undefined): string | undefined {
  const userAgent = getHeader(extra?.requestInfo?.headers, "user-agent");
  if (!userAgent || GENERIC_USER_AGENTS.test(userAgent)) return undefined;
  return normalizeActor(userAgent.split(/\s+/)[0]?.split("/")[0]);
}

export function resolveMcpActor(
  server: McpServer,
  extra?: McpExtraLike,
  fallbackActor?: string | (() => string | undefined),
): string {
  return (
    requestActor(extra) ??
    normalizeActor(server.server.getClientVersion()?.name) ??
    normalizeActor(typeof fallbackActor === "function" ? fallbackActor() : fallbackActor) ??
    userAgentActor(extra) ??
    "mcp"
  );
}
