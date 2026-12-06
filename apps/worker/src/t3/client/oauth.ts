import { z } from "zod";
import { normalizeT3McpUrl } from "@bitig/core";
import { generateOauthState, generatePkcePair } from "../crypto";
import { T3OAuthError } from "./errors";
import { isCloudflareAccessLoginRedirect } from "./fetch";

const BITIG_OAUTH_CLIENT_NAME = "Bitig";
/** Requested only when the T3 host advertises no `scopes_supported`. */
const DEFAULT_OAUTH_SCOPE = "mcp:tools";
const OAUTH_SCOPES_MAX = 50;
const OAUTH_SCOPE_TOKEN_MAX = 200;
/** RFC 6749 §3.3 `scope-token`: printable ASCII except space, `"` and `\`. */
const OAUTH_SCOPE_TOKEN = /^[\x21\x23-\x5B\x5D-\x7E]+$/u;
const DEFAULT_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function assertHttpsOrLoopbackUrl(rawUrl: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new T3OAuthError("invalid_metadata", `Invalid ${label} URL: ${rawUrl}`);
  }
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp = parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) {
    throw new T3OAuthError("invalid_metadata", `${label} must use https:// (or http:// on loopback)`);
  }
  return parsed;
}

const ProtectedResourceMetadataSchema = z.looseObject({
  resource: z.string().optional(),
  authorization_servers: z.array(z.string()).optional(),
});

const AuthorizationServerMetadataSchema = z.looseObject({
  issuer: z.string().min(1),
  authorization_endpoint: z.string().min(1),
  token_endpoint: z.string().min(1),
  registration_endpoint: z.string().min(1),
});

const ClientRegistrationResponseSchema = z.looseObject({
  client_id: z.string().min(1),
});

const TokenResponseSchema = z.looseObject({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().int().positive().optional(),
  scope: z.string().optional(),
});

export interface StartOAuthFlowResult {
  authorizationUrl: string;
  state: string;
  mcpUrl: string;
  issuer: string;
  tokenEndpoint: string;
  clientId: string;
  codeVerifier: string;
  redirectUri: string;
}

/**
 * Reads `scopes_supported` from OAuth metadata. A malformed field yields no scopes rather than
 * failing discovery, and invalid scope tokens are dropped.
 */
function parseScopesSupported(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== "object" || !("scopes_supported" in metadata)) return [];
  const raw = metadata.scopes_supported;
  if (!Array.isArray(raw)) return [];
  const scopes = new Set<string>();
  for (const item of raw) {
    if (
      typeof item === "string" &&
      item.length <= OAUTH_SCOPE_TOKEN_MAX &&
      OAUTH_SCOPE_TOKEN.test(item) &&
      scopes.size < OAUTH_SCOPES_MAX
    ) {
      scopes.add(item);
    }
  }
  return [...scopes];
}

/**
 * The scope Bitig requests: every scope the T3 host advertises, so the owner can grant the full
 * access that host project operations need (#BIT-148). The protected resource's list wins
 * (RFC 9728), then the authorization server's (RFC 8414), then `mcp:tools`.
 */
export function resolveT3OAuthScope(resourceMetadata: unknown, authServerMetadata: unknown): string {
  const fromResource = parseScopesSupported(resourceMetadata);
  if (fromResource.length > 0) return fromResource.join(" ");
  const fromAuthServer = parseScopesSupported(authServerMetadata);
  if (fromAuthServer.length > 0) return fromAuthServer.join(" ");
  return DEFAULT_OAUTH_SCOPE;
}

interface OAuthDiscovery {
  readonly scope: string;
  readonly endpoints: z.output<typeof AuthorizationServerMetadataSchema>;
}

function assertNotBlockedByCloudflareAccess(response: Response): void {
  if (!isCloudflareAccessLoginRedirect(response)) return;
  throw new T3OAuthError(
    "cloudflare_access_blocked",
    "Cloudflare Access blocked the request to T3. Verify your Service Auth policy allows the Worker's CF-Access-Client-Id / CF-Access-Client-Secret.",
  );
}

/** Reads the host's protected-resource metadata, which is optional and can name another authorization server. */
async function discoverProtectedResource(
  fetchFn: typeof fetch,
  origin: string,
): Promise<{ metadata: unknown; authServerOrigin: string }> {
  const response = await fetchFn(new URL("/.well-known/oauth-protected-resource", origin), {
    headers: { Accept: "application/json" },
    redirect: "manual",
  }).catch((err: unknown) => {
    throw new T3OAuthError("unreachable_host", `Could not reach T3 host at ${origin}: ${String(err)}`);
  });
  assertNotBlockedByCloudflareAccess(response);
  if (!response.ok) return { metadata: null, authServerOrigin: origin };

  const metadata: unknown = await response.json().catch(() => ({}));
  const firstServer = ProtectedResourceMetadataSchema.safeParse(metadata).data?.authorization_servers?.[0];
  return {
    metadata,
    authServerOrigin: firstServer ? assertHttpsOrLoopbackUrl(firstServer, "authorization_server").origin : origin,
  };
}

async function discoverOAuthServer(fetchFn: typeof fetch, origin: string): Promise<OAuthDiscovery> {
  const { metadata: resourceMetadata, authServerOrigin } = await discoverProtectedResource(fetchFn, origin);
  const response = await fetchFn(new URL("/.well-known/oauth-authorization-server", authServerOrigin), {
    headers: { Accept: "application/json" },
    redirect: "manual",
  }).catch((err: unknown) => {
    throw new T3OAuthError(
      "discovery_failed",
      `Failed to fetch OAuth metadata from ${authServerOrigin}: ${String(err)}`,
    );
  });
  assertNotBlockedByCloudflareAccess(response);
  if (!response.ok) {
    throw new T3OAuthError("discovery_failed", `OAuth metadata discovery returned HTTP ${String(response.status)}`);
  }

  const metadata: unknown = await response.json().catch(() => null);
  const parsed = AuthorizationServerMetadataSchema.safeParse(metadata);
  if (!parsed.success) {
    throw new T3OAuthError("invalid_metadata", "T3 OAuth server returned invalid metadata");
  }
  for (const key of ["authorization_endpoint", "token_endpoint", "registration_endpoint"] as const) {
    assertHttpsOrLoopbackUrl(parsed.data[key], key);
  }
  return { scope: resolveT3OAuthScope(resourceMetadata, metadata), endpoints: parsed.data };
}

/** Registers Bitig as a public OAuth client and returns its client ID. */
async function registerOAuthClient(
  fetchFn: typeof fetch,
  registrationEndpoint: string,
  client: { readonly name: string; readonly redirectUri: string },
): Promise<string> {
  const response = await fetchFn(registrationEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      client_name: client.name,
      redirect_uris: [client.redirectUri],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  }).catch((err: unknown) => {
    throw new T3OAuthError("registration_failed", `Dynamic client registration failed: ${String(err)}`);
  });
  if (!response.ok) {
    throw new T3OAuthError(
      "registration_failed",
      `Dynamic client registration returned HTTP ${String(response.status)}`,
    );
  }

  const parsed = ClientRegistrationResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new T3OAuthError("registration_failed", "T3 registration endpoint did not return a client_id");
  }
  return parsed.data.client_id;
}

export async function startT3OAuthFlow(input: {
  mcpUrl: string;
  redirectUri: string;
  clientName?: string | undefined;
  fetchFn?: typeof fetch | undefined;
}): Promise<StartOAuthFlowResult> {
  const { redirectUri, clientName = BITIG_OAUTH_CLIENT_NAME, fetchFn = fetch } = input;
  const { mcpUrl, origin } = normalizeT3McpUrl(input.mcpUrl);
  const { scope, endpoints } = await discoverOAuthServer(fetchFn, origin);
  const clientId = await registerOAuthClient(fetchFn, endpoints.registration_endpoint, {
    name: clientName,
    redirectUri,
  });

  const { codeVerifier, codeChallenge } = await generatePkcePair();
  const state = generateOauthState();

  const authUrl = new URL(endpoints.authorization_endpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("resource", mcpUrl);
  authUrl.searchParams.set("scope", scope);

  return {
    authorizationUrl: authUrl.toString(),
    state,
    mcpUrl,
    issuer: endpoints.issuer,
    tokenEndpoint: endpoints.token_endpoint,
    clientId,
    codeVerifier,
    redirectUri,
  };
}

export interface ExchangeOAuthCodeResult {
  accessToken: string;
  expiresInSeconds: number;
  scope: string;
}

export async function exchangeT3OAuthCode(input: {
  tokenEndpoint: string;
  code: string;
  redirectUri: string;
  clientId: string;
  codeVerifier: string;
  resource: string;
  fetchFn?: typeof fetch | undefined;
}): Promise<ExchangeOAuthCodeResult> {
  const fetchFn = input.fetchFn ?? fetch;
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    code_verifier: input.codeVerifier,
    resource: input.resource,
  });

  const response = await fetchFn(input.tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form.toString(),
  }).catch((err: unknown) => {
    throw new T3OAuthError("token_exchange_failed", `OAuth token request failed: ${String(err)}`);
  });

  if (!response.ok) {
    throw new T3OAuthError(
      "token_exchange_failed",
      `OAuth token endpoint returned HTTP ${String(response.status)}`,
    );
  }

  const json: unknown = await response.json().catch(() => null);
  const parsed = TokenResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new T3OAuthError("token_exchange_failed", "OAuth token endpoint returned an invalid payload");
  }

  return {
    accessToken: parsed.data.access_token,
    expiresInSeconds: parsed.data.expires_in ?? DEFAULT_TOKEN_TTL_SECONDS,
    scope: parsed.data.scope ?? DEFAULT_OAUTH_SCOPE,
  };
}
