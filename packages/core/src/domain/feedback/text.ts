/**
 * Plain-text sanitizers and allowed-origin normalization for feedback forms.
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import { FEEDBACK_ALLOWED_ORIGIN_MAX } from "./constants";

/**
 * Strips ASCII control characters (except `\n` and `\t`) and normalizes `\r\n`/`\r` to `\n`.
 */
export function sanitizePlainText(value: string): string {
  return (
    value
      .replace(/\r\n?/g, "\n")
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
      .trim()
  );
}

/**
 * Strips all ASCII control characters (including newlines) for single-line plain text.
 */
export function sanitizeSingleLinePlainText(value: string): string {
  return (
    value
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x1f\x7f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

const HTTP_ORIGIN_PATTERN =
  /^(https?):\/\/(?:([^/@?#]+)@)?(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/;

interface OriginParts {
  readonly scheme: string;
  readonly userInfo: string;
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly query: string;
  readonly hash: string;
}

function parseOriginParts(match: RegExpExecArray): OriginParts {
  return {
    scheme: (match[1] ?? "").toLowerCase(),
    userInfo: match[2] ?? "",
    hostname: (match[3] ?? "").toLowerCase(),
    port: match[4] ?? "",
    pathname: match[5] ?? "",
    query: match[6] ?? "",
    hash: match[7] ?? "",
  };
}

/** No credentials, no path beyond `/`, no query and no hash. */
function hasOnlyOriginComponents(parts: OriginParts): boolean {
  return (
    parts.userInfo === "" &&
    (parts.pathname === "" || parts.pathname === "/") &&
    parts.query === "" &&
    parts.hash === ""
  );
}

function isValidOriginHostname(hostname: string): boolean {
  return !(
    hostname === "" ||
    hostname.startsWith(".") ||
    hostname.endsWith(".") ||
    hostname.includes("..")
  );
}

function isValidOriginPort(port: string): boolean {
  if (port === "") return true;
  const portNum = Number(port);
  return Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535;
}

function formatOrigin(parts: OriginParts): string {
  const { scheme, hostname, port } = parts;
  const isDefaultPort = (scheme === "https" && port === "443") || (scheme === "http" && port === "80");
  const authority = port !== "" && !isDefaultPort ? `${hostname}:${port}` : hostname;
  return `${scheme}://${authority}`;
}

/**
 * Normalizes an allowed embed origin (e.g. `https://example.com/` -> `https://example.com`).
 * Returns `null` if the string is not a valid `http:` or `https:` origin without path/query/hash/credentials.
 */
export function normalizeAllowedOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > FEEDBACK_ALLOWED_ORIGIN_MAX) return null;
  const match = HTTP_ORIGIN_PATTERN.exec(trimmed);
  if (!match) return null;

  const parts = parseOriginParts(match);
  if (
    !hasOnlyOriginComponents(parts) ||
    !isValidOriginHostname(parts.hostname) ||
    !isValidOriginPort(parts.port)
  ) {
    return null;
  }
  return formatOrigin(parts);
}
