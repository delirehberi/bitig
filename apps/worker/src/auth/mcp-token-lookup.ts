import { DEFAULT_ORGANISATION_ID, type McpTokenTransport } from "@bitig/core";
import { McpTokenStore } from "@bitig/storage-d1";
import { digestMcpToken, MANAGED_MCP_TOKEN_PATTERN } from "../mcp-token-crypto";

interface TokenLookup {
  readonly token: string;
  readonly legacyToken: string;
  readonly transport: McpTokenTransport;
}

async function timingSafeEqualString(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [aHash, bHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(aHash, bHash);
}

async function resolveLegacyOrManagedMcpTokenOrgId(
  db: D1Database,
  { token, legacyToken, transport }: TokenLookup,
): Promise<string | null> {
  if (legacyToken && (await timingSafeEqualString(token, legacyToken))) {
    return DEFAULT_ORGANISATION_ID;
  }
  if (!MANAGED_MCP_TOKEN_PATTERN.test(token)) return null;
  return new McpTokenStore(db).resolveOrgId(
    await digestMcpToken(token),
    transport,
    new Date().toISOString(),
  );
}

/** Resolves a legacy or managed token to its organisation; `unavailable` when verification fails. */
export async function lookUpOrganisation(
  db: D1Database,
  lookup: TokenLookup,
): Promise<{ orgId: string | null } | "unavailable"> {
  try {
    return { orgId: await resolveLegacyOrManagedMcpTokenOrgId(db, lookup) };
  } catch {
    return "unavailable";
  }
}
