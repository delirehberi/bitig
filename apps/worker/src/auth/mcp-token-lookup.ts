import { DEFAULT_ORGANISATION_ID, type McpTokenTransport } from "@bitig/core";
import { McpTokenStore } from "@bitig/storage-d1";
import { timingSafeEqualString } from "../auth-crypto";
import { digestMcpToken, MANAGED_MCP_TOKEN_PATTERN } from "../mcp-token-crypto";

interface TokenLookup {
  readonly token: string;
  readonly legacyToken: string;
  readonly transport: McpTokenTransport;
}

interface ResolvedToken {
  readonly orgId: string | null;
  readonly label?: string | undefined;
}

async function resolveLegacyOrManagedMcpToken(
  db: D1Database,
  { token, legacyToken, transport }: TokenLookup,
): Promise<ResolvedToken> {
  if (legacyToken && (await timingSafeEqualString(token, legacyToken))) {
    return { orgId: DEFAULT_ORGANISATION_ID };
  }
  if (!MANAGED_MCP_TOKEN_PATTERN.test(token)) return { orgId: null };
  const found = await new McpTokenStore(db).resolveToken(
    await digestMcpToken(token),
    transport,
    new Date().toISOString(),
  );
  return found ?? { orgId: null };
}

/** Resolves a legacy or managed token to its organisation (and managed label); `unavailable` when verification fails. */
export async function lookUpOrganisation(db: D1Database, lookup: TokenLookup): Promise<ResolvedToken | "unavailable"> {
  try {
    return await resolveLegacyOrManagedMcpToken(db, lookup);
  } catch {
    return "unavailable";
  }
}
