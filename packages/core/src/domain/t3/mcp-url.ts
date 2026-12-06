import { ValidationError } from "../errors";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const HTTP_URL_PATTERN =
  /^(https?):\/\/(?:([^/@?#]+)@)?(\[[0-9a-fA-F:]+\]|[^/?#:]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/;

function throwUrlValidationError(rawUrl: string, message: string): never {
  throw new ValidationError("normalizeT3McpUrl", [
    {
      code: "custom",
      path: ["mcpUrl"],
      message,
      input: rawUrl,
    },
  ]);
}

interface McpUrlParts {
  readonly scheme: string;
  readonly userInfo: string;
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly query: string;
  readonly hash: string;
}

const DEFAULT_PORTS: ReadonlyMap<string, string> = new Map([
  ["https", "443"],
  ["http", "80"],
]);

function splitMcpUrl(rawUrl: string): McpUrlParts | undefined {
  const match = HTTP_URL_PATTERN.exec(rawUrl.trim());
  if (!match) return undefined;
  const group = (index: number): string => match[index] ?? "";
  return {
    scheme: group(1).toLowerCase(),
    userInfo: group(2),
    hostname: group(3).toLowerCase(),
    port: group(4),
    pathname: group(5),
    query: group(6),
    hash: group(7),
  };
}

function isAllowedMcpScheme({ scheme, hostname }: McpUrlParts): boolean {
  return scheme === "https" || (scheme === "http" && LOOPBACK_HOSTS.has(hostname));
}

function mcpUrlOrigin({ scheme, hostname, port }: McpUrlParts): string {
  const isDefaultPort = port === "" || port === DEFAULT_PORTS.get(scheme);
  return `${scheme}://${isDefaultPort ? hostname : `${hostname}:${port}`}`;
}

/**
 * Validates and normalizes a T3 Connect `/mcp` URL.
 * Requires HTTPS (or HTTP on localhost / 127.0.0.1 / [::1] for local testing) and `/mcp` path.
 */
export function normalizeT3McpUrl(rawUrl: string): { mcpUrl: string; origin: string } {
  const parts = splitMcpUrl(rawUrl);
  if (!parts) {
    throwUrlValidationError(rawUrl, "T3 MCP URL must be a valid URL (e.g. https://<host>/mcp)");
  }
  if (parts.userInfo !== "") {
    throwUrlValidationError(rawUrl, "T3 MCP URL must not contain credentials");
  }
  if (!isAllowedMcpScheme(parts)) {
    throwUrlValidationError(rawUrl, "T3 MCP URL must use https:// (or http:// on localhost)");
  }
  if (parts.query !== "" || parts.hash !== "") {
    throwUrlValidationError(rawUrl, "T3 MCP URL must not contain query parameters or fragments");
  }

  const cleanPath = parts.pathname.replace(/\/+$/u, "");
  if (cleanPath !== "" && cleanPath !== "/mcp") {
    throwUrlValidationError(rawUrl, "T3 MCP URL path must be /mcp");
  }
  const origin = mcpUrlOrigin(parts);
  return { origin, mcpUrl: `${origin}/mcp` };
}
